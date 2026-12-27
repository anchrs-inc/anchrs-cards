// The rules with no session around them: which topic, which card, and when.

import { describe, expect, test } from 'claude-code/testing'
import { STARTER_CARDS, accountCards, pickCard, plain, progressAfter, readDraft, whenAgain, type Shelf } from '../hooks/cards.ts'
import { STARTER_DECK } from '../hooks/deck.ts'
import { DAY, MINUTE, MOST_PER_DAY, afterMissed, afterNotNow, afterShown, mayShow, paceFrom } from '../hooks/pace.ts'
import { TOPICS, newFocus, noteRequest, noteTool, toolText, topicsOf } from '../hooks/topics.ts'

const NOON = new Date(2026, 11, 28, 12).getTime()
const EMPTY: Shelf = { account: [], mine: [], progress: {}, aside: {} }

describe('topics', () => {
  test('finds the subject of a request', () => {
    expect(topicsOf('This query is slow, can you add a composite index in Postgres?')).toEqual(['sql', 'indexes'])
    expect(topicsOf('Fix the useEffect loop in Profile.tsx')).toEqual(['react', 'typescript'])
    expect(topicsOf('Rebase my branch and fix the merge conflict')).toEqual(['git'])
  })

  test('stays silent on everyday words', () => {
    for (const text of [
      'Please rename this and tidy it up',
      'Go ahead and commit',
      'Find the node with the most children, and I promise to test it',
      'List last month’s card transactions and the sign-up metrics',
      'Update the index page and the home page',
      'See https://example.com for the brief',
      'Can you select a better name for the class?',
    ]) {
      expect(topicsOf(text)).toEqual([])
    }
  })

  test('reads the names in a tool call, never what is in the file', () => {
    const call = { tool: 'Write', file_path: '/work/app.py', content: 'kubectl and kafka' }
    expect(topicsOf(toolText(call))).toEqual(['python'])
  })

  test('older work fades, and one long turn cannot drown out the request', () => {
    const focus = newFocus()
    noteRequest(focus, 'Write a Dockerfile')
    for (let i = 0; i < 50; i += 1) noteTool(focus, 'src/main.go')
    expect(focus.weights).toEqual({ docker: 3, go: 3 })
    noteRequest(focus, 'thanks')
    noteRequest(focus, 'thanks')
    noteRequest(focus, 'thanks')
    expect(focus.weights).toEqual({})
  })
})

describe('the starter deck', () => {
  test('every card fits the strip, has a known topic and its own id', () => {
    expect(STARTER_CARDS).toHaveLength(STARTER_DECK.length)
    expect(new Set(STARTER_DECK.map(card => card.id)).size).toBe(STARTER_DECK.length)
    const known = new Set(TOPICS.map(topic => topic.id))
    expect(STARTER_DECK.flatMap(card => card.topics).filter(topic => !known.has(topic))).toEqual([])
  })

  test('has a card for every topic it can recognise', () => {
    const covered = new Set(STARTER_DECK.flatMap(card => card.topics))
    expect(TOPICS.map(topic => topic.id).filter(topic => !covered.has(topic))).toEqual([])
  })
})

describe('picking a card', () => {
  test('shows nothing when nothing fits and nothing is due', () => {
    expect(pickCard(EMPTY, newFocus(), NOON, false)).toBeNull()
  })

  test('picks a card about the work', () => {
    const focus = newFocus()
    noteRequest(focus, 'Rename a column in this migration without downtime')
    const pick = pickCard(EMPTY, focus, NOON, false)
    expect(pick?.fits).toBe(true)
    expect(pick?.card.key).toBe('starter:migration-column')
  })

  test('one passing mention in a tool call is not enough', () => {
    const focus = newFocus()
    noteRequest(focus, 'tidy this up')
    noteTool(focus, 'deploy/Dockerfile')
    expect(pickCard(EMPTY, focus, NOON, false)).toBeNull()
  })

  test('prefers the learner’s own due card when both fit', () => {
    const [own] = accountCards({
      flashcards: [{ id: 7, question: 'What does kubectl drain do?', answer: 'It moves pods off a node.', truncated_fields: [], deck: null }],
    })
    const focus = newFocus()
    noteRequest(focus, 'Why does kubectl drain hang?')
    expect(pickCard({ ...EMPTY, account: own ? [own] : [] }, focus, NOON, false)?.card.key).toBe('anchrs:7')
  })

  test('falls back to a card that is due, and leaves out one set aside', () => {
    const progress = { 'starter:lru': { dueAt: NOON - 1, days: 3, reviews: 1 } }
    expect(pickCard({ ...EMPTY, progress }, newFocus(), NOON, false)?.card.key).toBe('starter:lru')
    expect(pickCard({ ...EMPTY, progress, aside: { 'starter:lru': NOON + 1 } }, newFocus(), NOON, false)).toBeNull()
  })

  test('a card that isn’t due yet never comes back early, even when it fits', () => {
    const focus = newFocus()
    noteRequest(focus, 'kubectl')
    const progress = { 'starter:k8s-probes': { dueAt: NOON + DAY, days: 3, reviews: 1 } }
    expect(pickCard({ ...EMPTY, progress }, focus, NOON, false)).toBeNull()
  })

  test('offers any new card when the person asks', () => {
    expect(pickCard(EMPTY, newFocus(), NOON, true)?.fits).toBe(false)
  })
})

describe('pace', () => {
  const fresh = paceFrom(undefined, NOON)

  test('leaves ten minutes between cards that fit, and thirty before one that is only due', () => {
    const pace = afterShown(fresh, NOON)
    expect(mayShow(pace, NOON + 9 * MINUTE, 'fits')).toBe(false)
    expect(mayShow(pace, NOON + 10 * MINUTE, 'fits')).toBe(true)
    expect(mayShow(pace, NOON + 10 * MINUTE, 'due')).toBe(false)
    expect(mayShow(pace, NOON + 30 * MINUTE, 'due')).toBe(true)
  })

  test('goes quiet for the day after three cards nobody touched', () => {
    const pace = afterMissed(afterMissed(afterMissed(fresh)))
    expect(mayShow(pace, NOON + 5 * 60 * MINUTE, 'fits')).toBe(false)
    expect(mayShow(paceFrom(pace, NOON + DAY), NOON + DAY, 'fits')).toBe(true)
    // Asking for a card always works.
    expect(mayShow(pace, NOON, 'asked')).toBe(true)
  })

  test('Not now buys a longer rest', () => {
    const pace = afterNotNow(fresh, NOON)
    expect(mayShow(pace, NOON + 44 * MINUTE, 'fits')).toBe(false)
    expect(mayShow(pace, NOON + 45 * MINUTE, 'fits')).toBe(true)
  })

  test('stops at the most cards for one day', () => {
    expect(mayShow({ ...fresh, shown: MOST_PER_DAY }, NOON, 'fits')).toBe(false)
  })

  test('survives a damaged saved value', () => {
    expect(paceFrom('broken', NOON)).toEqual(fresh)
  })
})

describe('when a card comes back', () => {
  test('grows with better answers and starts over after Again', () => {
    const good = progressAfter('good', undefined, NOON)
    expect(good.days).toBe(3)
    expect(progressAfter('good', good, NOON).days).toBe(8)
    expect(progressAfter('hard', undefined, NOON).days).toBe(1)
    expect(progressAfter('easy', undefined, NOON).days).toBe(7)
    expect(progressAfter('again', good, NOON)).toEqual({ dueAt: NOON + 10 * MINUTE, days: 0, reviews: 2 })
  })

  test('says it in plain words', () => {
    expect(whenAgain(NOON + 10 * MINUTE, NOON)).toBe('in a few minutes')
    expect(whenAgain(NOON + 5 * 60 * MINUTE, NOON)).toBe('later today')
    expect(whenAgain(NOON + DAY, NOON)).toBe('tomorrow')
    expect(whenAgain(NOON + 3 * DAY, NOON)).toBe('in 3 days')
  })
})

describe('card text', () => {
  test('drops markup and terminal codes, and keeps code whole', () => {
    expect(plain('<b>What</b> is<br>a \u001b[31mstack?\u202e')).toBe('What is a [31mstack?')
    expect(plain('Array<string> or Vec<T>?')).toBe('Array<string> or Vec<T>?')
    expect(plain('a &lt; b &amp;&amp; c')).toBe('a < b && c')
  })

  test('leaves cards with pictures, sound or cut text for the full quiz', () => {
    const row = { id: 1, question: 'Q?', answer: 'A.', truncated_fields: [], deck: null }
    expect(accountCards({ flashcards: [row] })).toHaveLength(1)
    expect(accountCards({ flashcards: [{ ...row, answer: '<img src="x.png">' }] })).toEqual([])
    expect(accountCards({ flashcards: [{ ...row, answer: '[sound:a.mp3]' }] })).toEqual([])
    expect(accountCards({ flashcards: [{ ...row, truncated_fields: ['answer'] }] })).toEqual([])
    const text = { type: 'text', text: 'Q?' }
    expect(accountCards({ flashcards: [{ ...row, import_content: {} }] })).toHaveLength(1)
    expect(accountCards({ flashcards: [{ ...row, import_content: { front: [text], back: [text] } }] })).toHaveLength(1)
    expect(accountCards({ flashcards: [{ ...row, import_content: { front: [text, { type: 'image', url: 'x' }] } }] })).toEqual([])
    expect(accountCards({ flashcards: [{ ...row, import_content: { back: [{ type: 'audio', url: 'x' }] } }] })).toEqual([])
    expect(accountCards({ flashcards: [{ ...row, answer: 'x'.repeat(500) }] })).toEqual([])
    expect(accountCards(null)).toEqual([])
  })
})

describe('a drafted card', () => {
  test('is read from the model’s reply', () => {
    expect(readDraft('```json\n{"front": "What is a mutex?", "back": "A lock."}\n```')).toEqual({ front: 'What is a mutex?', back: 'A lock.' })
  })

  test('is dropped when it is empty, broken or holds something private', () => {
    expect(readDraft('{"front": "", "back": ""}')).toBeNull()
    expect(readDraft('no card')).toBeNull()
    expect(readDraft('{"front": "Q?"}')).toBeNull()
    for (const secret of ['sk-abcdefgh12345678', 'ana@example.com', '10.0.0.12', 'https://example.com', '/srv/app/config/prod.yml']) {
      expect(readDraft(JSON.stringify({ front: 'What is it?', back: secret }))).toBeNull()
    }
  })
})
