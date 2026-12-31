// One flashcard above the message box while Claude works, for people who said yes
// to it. They added Anchrs Flashcards to make and review cards in a conversation,
// so nothing of their work is read before that.
//
// What it reads after the yes: the words of the request, and the file names and
// the start of the commands of tool calls, to tell which subject the work is
// about. That happens in this process and is never sent anywhere. See README.md
// for the two things that do leave the computer.

import type { EngineInterface } from 'claude-code'
import {
  ACCOUNT_RATING,
  DRAFT_RULES,
  DRAFT_SHAPE,
  accountCards,
  pickCard,
  progressAfter,
  readDraft,
  toCard,
  whenAgain,
  type Card,
  type Draft,
  type Progress,
  type Rating,
  type Shelf,
} from './cards.ts'
import {
  DAY,
  MINUTE,
  WAIT_IF_DUE,
  WAIT_IF_IT_FITS,
  afterAnswered,
  afterMissed,
  afterNotNow,
  afterShown,
  mayShow,
  paceFrom,
  type Pace,
} from './pace.ts'
import { labelOf, newFocus, noteRequest, noteTool, toolText } from './topics.ts'

// A card in Anchrs as it was when its answer came up, and the key its rating is
// sent with: one per opened answer, kept for a second try, so that a retry is
// never counted twice and another session's answer is never taken for this one.
type Opened = { version: string; key: string }

type View =
  | { kind: 'none' }
  // Asks once whether they want cards at all.
  | { kind: 'offer' }
  | { kind: 'front'; card: Card; why: 'fits' | 'due' | 'asked' }
  // `retry` is a rating that may or may not have reached Anchrs.
  | { kind: 'back'; card: Card; opened?: Opened; turnsLeft: number; retry?: Rating }
  | { kind: 'done'; text: string }
  | { kind: 'drafting' }
  | { kind: 'draft'; draft: Draft; key: string; hasFailed: boolean }

const CHECK_EVERY = 5_000
const DONE_STAYS = 12_000
const TIME_TO_READ = 15_000
const ACCOUNT_REFRESH = 20 * MINUTE
const MOST_PAGES = 10
const MOST_DECKS = 10
const ENOUGH_CARDS = 100
const PLUGIN = 'anchrs'
const SERVER = 'anchrs'
const DECK_NAME = 'From Claude Code'

// Kept for this session only.
const focus = newFocus()
let view: View = { kind: 'none' }
// True once an app has drawn the strip: the terminal, the desktop app or VS Code.
// It stays false in a run that nobody watches, such as `claude -p`. Whether the
// session is interactive can't tell, because that is false in both apps.
let isSeen = false
let needsCatchUp = false
let isOn = false
// True until they were asked.
let mayOffer = false
let turnStartedAt: number | null = null
let shownAt = 0
let isAskingPerson = false
// True while Claude waits on them, such as at a permission prompt, which covers the strip.
let isWaiting = false
let isBusy = false
// True while the strip can't be seen: the person folded it, or it has no room.
let isHidden = false
let checkTimer: { cancel: () => void } | null = null
let doneTimer: { cancel: () => void } | null = null

// The learner's Anchrs account, once they connect it.
let server: string | null = null
let profileId: string | undefined
let account: Card[] = []
let accountReadAt = 0

const shelf: { mine: Card[]; progress: Record<string, Progress>; aside: Record<string, number> } = {
  mine: [],
  progress: {},
  aside: {},
}

function currentShelf(): Shelf {
  return { account, mine: shelf.mine, progress: shelf.progress, aside: shelf.aside }
}

// The name its command got: /cards, or a longer one where that is taken.
let commandName: string | null = null

function typed(word: string): string {
  return '/' + (commandName ?? 'cards') + ' ' + word
}

function show($: EngineInterface, next: View): void {
  view = next
  $.ui.invalidate('ui.render')
}

// Counts each time the person closed the strip or asked for something else in
// it. Slow work notes the count first, and shows its result only if it still holds.
let moves = 0

function close($: EngineInterface): void {
  moves += 1
  show($, { kind: 'none' })
}

// Cards and progress are saved one key each, so that sessions side by side
// don't overwrite one another.
async function loadShelf($: EngineInterface): Promise<void> {
  const now = await $.clock.now()
  for (const key of await $.store.keys()) {
    const value = await $.store.get(key)
    if (key.startsWith('aside:')) {
      if (typeof value === 'number' && value > now) shelf.aside[key.slice('aside:'.length)] = value
      else await $.store.delete(key).catch(() => undefined)
      continue
    }
    if (typeof value !== 'object' || value === null) continue
    if (key.startsWith('progress:')) shelf.progress[key.slice('progress:'.length)] = value as Progress
    if (key.startsWith('mine:') && !shelf.mine.some(card => card.key === key)) {
      const { front, back } = value as Partial<Draft>
      const card = typeof front === 'string' && typeof back === 'string' ? toCard(key, front, back) : null
      if (card) shelf.mine.push(card)
    }
  }
}

// Sessions side by side share the store. These two take over what another one
// saved for this card since this one last looked, and say whether it did.
async function answeredElsewhere($: EngineInterface, card: Card): Promise<boolean> {
  return takeOverAnswer(card, await $.store.get('progress:' + card.key))
}

function takeOverAnswer(card: Card, saved: unknown): boolean {
  const progress = saved as Progress | undefined
  if (progress === undefined || progress.reviews <= (shelf.progress[card.key]?.reviews ?? 0)) return false
  shelf.progress[card.key] = progress
  return true
}

async function changedElsewhere($: EngineInterface, card: Card): Promise<boolean> {
  const aside = Number((await $.store.get('aside:' + card.key)) ?? 0)
  const isNewlyAside = aside > (shelf.aside[card.key] ?? 0)
  if (isNewlyAside) shelf.aside[card.key] = aside
  return (await answeredElsewhere($, card)) || isNewlyAside
}

async function readPace($: EngineInterface): Promise<Pace> {
  return paceFrom(await $.store.get('pace'), await $.clock.now())
}

// Sessions side by side share these limits. A save lands only if no other
// session saved since the read, and otherwise starts over from what that one saved.
async function changePace($: EngineInterface, change: (pace: Pace) => Pace | null): Promise<boolean> {
  for (let tries = 0; tries < 5; tries += 1) {
    const held = await $.store.get('pace', { isVersioned: true })
    const next = change(paceFrom(held.value, await $.clock.now()))
    if (next === null) return false
    if ((await $.store.set('pace', next, { ifVersion: held.version })).isSet) return true
  }
  return false
}

// --- The learner's Anchrs account --------------------------------------------

type Answer = Record<string, unknown>

// The answer was no: from Anchrs, or for a card on this computer from the check
// before saving. Any other error means that it may still have gone through.
class Refusal extends Error {
  code: string
  constructor(code: string) {
    super('refused: ' + code)
    this.code = code
  }
}

function refusalOf(error: unknown): string | undefined {
  return error instanceof Refusal ? error.code : undefined
}

async function anchrs($: EngineInterface, tool: string, args: Record<string, unknown>): Promise<Answer> {
  if (server === null) throw new Error('not connected')
  const result = await $.mcp.call(server, tool, args)
  if (result.isError) {
    const code = result._meta?.['error']
    throw new Refusal(typeof code === 'string' ? code : 'unknown')
  }
  if (typeof result.structuredContent === 'object' && result.structuredContent !== null) return result.structuredContent as Answer
  const text = result.content.findLast(block => block.type === 'text')?.text
  return JSON.parse(text ?? '{}') as Answer
}

async function readAccount($: EngineInterface): Promise<void> {
  const now = await $.clock.now()
  if (server === null || now - accountReadAt < ACCOUNT_REFRESH) return
  accountReadAt = now
  const cards: Card[] = []
  let after: unknown
  // Long cards and cards with pictures don't fit here, so a page can hold none
  // that do. Reads on until there is plenty to pick from, within a limit.
  for (let page = 0; page < MOST_PAGES && cards.length < ENOUGH_CARDS; page += 1) {
    const due = await anchrs($, 'list_flashcards', { due_only: true, limit: 100, ...(after ? { after_id: after } : {}) })
    cards.push(...accountCards(due))
    after = due['next_after_id']
    if (typeof after !== 'number') break
  }
  account = cards
}

type Connection = 'connected' | 'needs-sign-in' | 'unavailable'

async function connect($: EngineInterface): Promise<Connection> {
  const answer = await $.mcp.connect(SERVER)
  if (!answer.isConnected) {
    forgetAccount()
    return answer.reason === 'auth' ? 'needs-sign-in' : 'unavailable'
  }
  server = answer.server
  try {
    const profile = await anchrs($, 'get_account', {})
    const id = typeof profile['id'] === 'string' ? profile['id'] : undefined
    if (id === undefined || id !== profileId) account = []
    profileId = id
    accountReadAt = 0
    await readAccount($)
    return 'connected'
  } catch (error) {
    forgetAccount()
    throw error
  }
}

function forgetAccount(): void {
  server = null
  profileId = undefined
  account = []
  accountReadAt = 0
}

// What may have changed in another session since the last turn here.
async function catchUp($: EngineInterface): Promise<void> {
  needsCatchUp = false
  await readSwitch($)
  await reconnect($)
}

async function readSwitch($: EngineInterface): Promise<void> {
  const saved = await $.store.get('isOn')
  isOn = saved === true
  mayOffer = saved === undefined && (await $.store.get('isOffered')) !== true
}

// After the first /cards connect, later sessions pick the account up by themselves.
async function reconnect($: EngineInterface): Promise<void> {
  if ((await $.store.get('isConnecting')) !== true) return
  if (server === null) await connect($)
  else await readAccount($)
}

function otherAccount(): string {
  return 'Anchrs is now signed in to another account. Type ' + typed('connect') + ' to use that one.'
}

// Anchrs refuses a write that names another account than the one signed in.
function ownAccount(): { expected_profile_id?: string } {
  return profileId === undefined ? {} : { expected_profile_id: profileId }
}

// --- Showing a card ----------------------------------------------------------

async function maybeShow($: EngineInterface): Promise<void> {
  if (!isSeen) return
  // In the desktop app the first turn can start before the strip is drawn.
  if (needsCatchUp) await catchUp($).catch(() => undefined)
  if (mayOffer) return offer($)
  if (!isOn || isHidden || isAskingPerson || isWaiting || isBusy || view.kind !== 'none' || turnStartedAt === null) return
  const move = moves
  const now = await $.clock.now()
  const waited = now - turnStartedAt
  if (waited < WAIT_IF_IT_FITS) return
  const pick = pickCard(currentShelf(), focus, now, false)
  if (!pick || (!pick.fits && waited < WAIT_IF_DUE)) return
  const why = pick.fits ? 'fits' : 'due'
  if (!mayShow(await readPace($), now, why)) return
  await readSwitch($)
  if (!isOn) return
  // If so, the next check picks again.
  if (await changedElsewhere($, pick.card)) return
  // Saved before the card shows: if it can't be counted, it doesn't show.
  if (!(await changePace($, pace => (mayShow(pace, now, why) ? afterShown(pace, now) : null)))) return
  // While the store answers, the turn can end, a dialog can open, or they can
  // turn the cards off.
  if (move !== moves || !isOn || turnStartedAt === null || isAskingPerson || isWaiting || isBusy || view.kind !== 'none') return
  shownAt = now
  show($, { kind: 'front', card: pick.card, why })
}

// Asked once, in a wait long enough to read it, and never again: whoever wants
// cards later types /cards on.
async function offer($: EngineInterface): Promise<void> {
  // With no command, they couldn't change their answer later.
  if (commandName === null) return
  if (isHidden || isAskingPerson || isWaiting || isBusy || view.kind !== 'none' || turnStartedAt === null) return
  const move = moves
  if ((await $.clock.now()) - turnStartedAt < WAIT_IF_DUE) return
  await readSwitch($)
  if (!mayOffer) return
  // Saved before it shows, and only by one session: if it can't be, it doesn't show.
  const held = await $.store.get('isOffered', { isVersioned: true })
  mayOffer = false
  if (held.value === true || !(await $.store.set('isOffered', true, { ifVersion: held.version })).isSet) return
  if (move !== moves || turnStartedAt === null || isAskingPerson || isWaiting || isBusy || view.kind !== 'none') return
  show($, { kind: 'offer' })
}

async function acceptOffer($: EngineInterface): Promise<void> {
  close($)
  const move = moves
  isOn = true
  await $.store.set('isOn', true)
  // Whoever connected Anchrs in this plugin already studies their own cards.
  await $.store.set('isConnecting', true)
  await reconnect($).catch(() => undefined)
  // They may have turned the cards off or opened another one meanwhile.
  if (move !== moves) return
  // Nothing was read before this yes, so the request is looked up now.
  const last = await lastTexts($)
  if (move !== moves) return
  noteRequest(focus, last.user)
  await showNow($)
}

async function showNow($: EngineInterface, not?: string): Promise<void> {
  moves += 1
  const move = moves
  const now = await $.clock.now()
  let pick = pickCard(currentShelf(), focus, now, true, not)
  while (pick && (await changedElsewhere($, pick.card))) pick = pickCard(currentShelf(), focus, now, true, not)
  if (move !== moves) return
  if (pick) show($, { kind: 'front', card: pick.card, why: 'asked' })
  else await finish($, 'No more cards right now.')
}

async function finish($: EngineInterface, text: string): Promise<void> {
  doneTimer?.cancel()
  const done: View = { kind: 'done', text }
  show($, done)
  doneTimer = $.clock.after(DONE_STAYS, () => {
    if (view === done) show($, { kind: 'none' })
  })
}

async function notNow($: EngineInterface, card: Card): Promise<void> {
  const now = await $.clock.now()
  shelf.aside[card.key] = now + DAY
  close($)
  await changePace($, pace => afterNotNow(pace, now))
  await $.store.set('aside:' + card.key, now + DAY)
}

async function turnOff($: EngineInterface): Promise<void> {
  isOn = false
  mayOffer = false
  close($)
  await $.store.set('isOn', false)
  $.ui.toast('Cards are off. Type ' + typed('on') + ' to bring them back.')
}

// --- Rating ------------------------------------------------------------------

// Opens the answer. A card from the learner's account is read again first, so
// the answer and the version they rate belong together, however old the list is.
async function reveal($: EngineInterface, card: Card): Promise<void> {
  if (isBusy) return
  if (card.accountId === undefined) return show($, { kind: 'back', card, turnsLeft: 2 })
  isBusy = true
  const move = moves
  try {
    const found = await anchrs($, 'get_flashcard', { id: card.accountId })
    const row = (found['flashcard'] ?? {}) as { due_for_review?: unknown; review_version?: unknown }
    const [fresh] = accountCards({ flashcards: [row] })
    const isGone = !fresh || fresh.front !== card.front || row.due_for_review === false
    if (isGone) dropFromAccount(card)
    if (move !== moves) return
    if (isGone) {
      await finish($, 'You already reviewed that card, or it changed in Anchrs.')
    } else if (typeof row.review_version === 'string') {
      const key = 'claude-code-cards:' + card.accountId + ':' + (await $.clock.now()) + '-' + Math.random().toString(36).slice(2)
      show($, { kind: 'back', card: fresh, opened: { version: row.review_version, key }, turnsLeft: 2 })
    } else {
      throw new Error('no review version')
    }
  } catch (error) {
    if (refusalOf(error) === 'record_not_found') dropFromAccount(card)
    if (move === moves) await finish($, 'Couldn’t open that card in Anchrs just now.')
  } finally {
    isBusy = false
  }
}

function dropFromAccount(card: Card): void {
  account = account.filter(other => other.key !== card.key)
}

// Sends the rating for the card as it was shown. A second try sends exactly the
// same thing, so one answer is never counted twice.
async function rateInAccount($: EngineInterface, cardId: number, opened: Opened, rating: Rating): Promise<number> {
  const saved = await anchrs($, 'submit_review', {
    card_id: cardId,
    rating: ACCOUNT_RATING[rating],
    review_version: opened.version,
    idempotency_key: opened.key,
    ...ownAccount(),
  })
  return typeof saved['due_at'] === 'string' ? Date.parse(saved['due_at']) : Number.NaN
}

// Saves the rating the learner chose, and says when the card is due again: in
// Anchrs for a card from their account, on this computer for any other.
async function saveRating($: EngineInterface, card: Card, rating: Rating, opened: Opened | undefined, now: number): Promise<number> {
  if (card.accountId !== undefined && opened !== undefined) {
    const dueAt = await rateInAccount($, card.accountId, opened, rating)
    dropFromAccount(card)
    return dueAt
  }
  const held = await $.store.get('progress:' + card.key, { isVersioned: true })
  if (takeOverAnswer(card, held.value)) throw new Refusal('stale_review')
  const progress = progressAfter(rating, shelf.progress[card.key], now)
  // Lands only if no other session saved an answer since that read.
  if (!(await $.store.set('progress:' + card.key, progress, { ifVersion: held.version })).isSet) {
    await answeredElsewhere($, card)
    throw new Refusal('stale_review')
  }
  shelf.progress[card.key] = progress
  return progress.dueAt
}

async function rate($: EngineInterface, card: Card, rating: Rating, opened?: Opened): Promise<void> {
  if (isBusy) return
  isBusy = true
  const move = moves
  try {
    const now = await $.clock.now()
    const dueAt = await saveRating($, card, rating, opened, now)
    // The answer is saved, so nothing from here on may offer to save it again.
    const saved = Number.isNaN(dueAt) ? 'Saved.' : 'Saved. Back ' + whenAgain(dueAt, now) + '.'
    const more = await afterRating($, now)
    if (move === moves) await finish($, saved + more)
  } catch (error) {
    const code = refusalOf(error)
    const isStale = code === 'stale_review' || code === 'record_not_found'
    if (code === 'account_mismatch') forgetAccount()
    if (isStale) dropFromAccount(card)
    if (move !== moves) return
    if (code === 'account_mismatch') {
      await finish($, otherAccount())
    } else if (isStale) {
      const isLocal = card.accountId === undefined
      await finish($, isLocal ? 'You already answered that card. The first answer stands.' : 'That card changed in Anchrs, so this answer wasn’t saved.')
    } else {
      show($, { kind: 'back', card, ...(opened === undefined ? {} : { opened }), turnsLeft: 2, retry: rating })
    }
  } finally {
    isBusy = false
  }
}

// The counting around an answer. When it fails, the answer still stands.
async function afterRating($: EngineInterface, now: number): Promise<string> {
  try {
    await changePace($, pace => afterAnswered(pace, now))
    return await invitation($)
  } catch {
    return ''
  }
}

// Said once, after a third answer: how to keep going with cards of their own.
async function invitation($: EngineInterface): Promise<string> {
  if (server !== null || (await $.store.get('isInvited')) === true) return ''
  const answers = Object.values(shelf.progress).reduce((sum, progress) => sum + progress.reviews, 0)
  if (answers < 3) return ''
  await $.store.set('isInvited', true)
  return ' To study your own Anchrs cards here, type ' + typed('connect') + '.'
}

// --- A card from the work ----------------------------------------------------

let draftCount = 0

async function lastTexts($: EngineInterface): Promise<{ user: string; assistant: string }> {
  const read = await $.session.messages({ last: 40 })
  const messages = Array.isArray(read) ? read : []
  const last = (role: 'user' | 'assistant') =>
    messages.findLast(message => message.role === role && message.text.trim() !== '')?.text.slice(0, 6000) ?? ''
  return { user: last('user'), assistant: last('assistant') }
}

// Runs only when the person asks for it. Their last request and Claude's last
// reply go to a small Claude model, through their own Claude Code sign-in.
async function draftFromWork($: EngineInterface): Promise<void> {
  if (isBusy) return
  isBusy = true
  moves += 1
  const move = moves
  show($, { kind: 'drafting' })
  try {
    const last = await lastTexts($)
    const answer = await $.model.complete({
      model: 'haiku',
      system: DRAFT_RULES,
      prompt: '<request>\n' + last.user + '\n</request>\n<reply>\n' + last.assistant + '\n</reply>',
      schema: DRAFT_SHAPE,
      maxTokens: 500,
      timeoutMs: 25_000,
    })
    const draft = answer.isAnswered ? readDraft(answer.text) : null
    // One key per draft, so that pressing Save again can't save it twice.
    const key = 'mine:' + (await $.clock.now()) + '-' + (draftCount += 1)
    if (move !== moves) return
    if (draft) show($, { kind: 'draft', draft, key, hasFailed: false })
    else await finish($, answer.isAnswered ? 'Nothing here makes a good card yet.' : 'Couldn’t write a card just now.')
  } catch {
    if (move === moves) await finish($, 'Couldn’t write a card just now.')
  } finally {
    isBusy = false
  }
}

// Anchrs answers a repeated key with the deck it made the first time, so every
// session files into the same deck. A deck they deleted gets a new key.
async function saveToAccount($: EngineInterface, draft: Draft, key: string): Promise<void> {
  // create_deck can't name the account it expects, so that is checked first.
  const profile = await anchrs($, 'get_account', {})
  if (profile['id'] !== profileId) throw new Refusal('account_mismatch')
  const save = async (deckNumber: number) => {
    const made = await anchrs($, 'create_deck', { name: DECK_NAME, idempotency_key: 'claude-code-cards:deck:' + deckNumber })
    const deckId = (made['deck'] as { id?: unknown } | undefined)?.id
    await anchrs($, 'create_flashcards', {
      deck_id: deckId,
      cards: [draft],
      idempotency_key: key + ':' + deckNumber,
      ...ownAccount(),
    })
  }
  // They may have deleted several, and from another computer. Each one passed is
  // remembered first, so that pressing Save again goes on from there.
  let deckNumber = Number((await $.store.get('deckNumber')) ?? 1)
  for (let tries = 1; ; tries += 1) {
    try {
      return await save(deckNumber)
    } catch (error) {
      if (refusalOf(error) !== 'record_not_found') throw error
      deckNumber += 1
      await $.store.set('deckNumber', deckNumber)
      if (tries === MOST_DECKS) throw error
    }
  }
}

async function saveDraft($: EngineInterface, draft: Draft, key: string): Promise<void> {
  if (isBusy) return
  isBusy = true
  const move = moves
  // Their card is at stake, so they hear how it went even after moving on.
  const tell = async (text: string) => (move === moves ? finish($, text) : $.ui.toast(text))
  try {
    const now = await $.clock.now()
    if (server !== null) {
      await saveToAccount($, draft, 'claude-code-cards:' + key)
      await tell('Saved to your Anchrs deck “' + DECK_NAME + '”.')
    } else {
      const card = toCard(key, draft.front, draft.back)
      if (!card) throw new Error('the draft is no card')
      const progress: Progress = { dueAt: now + DAY, days: 1, reviews: 0 }
      await $.store.set(key, draft)
      await $.store.set('progress:' + key, progress)
      shelf.mine.push(card)
      shelf.progress[key] = progress
      await tell('Saved on this computer. It comes back tomorrow.')
    }
  } catch (error) {
    // The card stays on screen. Without that account, Save keeps it on this computer.
    if (refusalOf(error) === 'account_mismatch') {
      forgetAccount()
      $.ui.toast(otherAccount(), { timeoutMs: 12_000 })
    }
    if (move === moves) show($, { kind: 'draft', draft, key, hasFailed: true })
    else $.ui.toast('Your new card wasn’t saved. Its question was: ' + draft.front, { timeoutMs: 12_000 })
  } finally {
    isBusy = false
  }
}

// --- /cards ------------------------------------------------------------------

// Registering a name takes it over, so this looks first whether it is taken: by
// another plugin, or by a command the person wrote themselves.
async function registerCommand($: EngineInterface): Promise<void> {
  const known = await $.command.list().catch(() => [])
  for (const name of ['cards', 'anchrs-cards']) {
    if (known.some(command => command.name === name && command.plugin !== PLUGIN)) continue
    try {
      await $.command.register({
        name,
        description: 'Study a flashcard, or make one from this work',
        argumentHint: '[on|off|make|connect]',
        immediate: true,
      })
      commandName = name
      return
    } catch {
      // Claude Code keeps this name for itself.
    }
  }
}

// A plugin that loads later can still take the name over.
async function isOurs($: EngineInterface, name: string): Promise<boolean> {
  if (name !== commandName) return false
  const known = await $.command.list().catch(() => [])
  const owner = known.find(command => command.name === name)?.plugin
  return owner === undefined || owner === PLUGIN
}

async function runCommand($: EngineInterface, word: string): Promise<void> {
  if (word === 'on' || word === 'off') {
    if (word === 'off') return turnOff($)
    isOn = true
    mayOffer = false
    await $.store.set('isOn', true)
    $.ui.toast('Cards are on. One shows now and then while Claude works.')
  } else if (word === 'make') {
    await draftFromWork($)
  } else if (word === 'connect') {
    await $.store.set('isConnecting', true)
    const outcome = await connect($).catch((): Connection => 'unavailable')
    $.ui.toast(
      outcome === 'connected'
        ? 'Anchrs is connected. ' + (account.length === 1 ? '1 due card is' : account.length + ' due cards are') + ' ready to study here.'
        : outcome === 'needs-sign-in'
          ? 'Type /mcp, choose Anchrs and sign in. Your due cards then show up here.'
          : 'Couldn’t reach Anchrs. Type ' + typed('connect') + ' to try again.',
      { timeoutMs: 12_000 },
    )
  } else if (word === '') {
    await showNow($)
  } else {
    $.ui.toast(
      'Type ' + typed('').trim() + ' for a card now, ' + typed('make') + ' for one from this work, ' + typed('connect') + ' for your own, or ' + typed('off') + '.',
      { timeoutMs: 12_000 },
    )
  }
}

// --- Hooks -------------------------------------------------------------------

export function register(on: import('claude-code').On): void {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await readSwitch($)
    await loadShelf($)
    await registerCommand($)
    return started
  })

  on('command.run', { command: ['cards', 'anchrs-cards'] }, async ($, e, next) => {
    if (!(await isOurs($, e.command))) return next(e)
    await runCommand($, e.args.trim().toLowerCase())
    return {}
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      if (isOn) noteRequest(focus, e.text)
      turnStartedAt = await $.clock.now()
      checkTimer?.cancel()
      checkTimer = $.clock.every(CHECK_EVERY, () => maybeShow($))
      // Not awaited: Claude's turn never waits for Anchrs.
      needsCatchUp = true
      if (isSeen) catchUp($).catch(() => undefined)
    }
    return next(e)
  })

  // Time at a prompt is neither work to wait for nor time to read a card. A card
  // that was up comes back once they have answered.
  on('session.state', async ($, e, next) => {
    const wasWaiting = isWaiting
    isWaiting = e.status === 'waiting'
    if (wasWaiting && !isWaiting) {
      shownAt = await $.clock.now()
      if (turnStartedAt !== null) turnStartedAt = shownAt
    }
    if (wasWaiting !== isWaiting) $.ui.invalidate('ui.render')
    return next(e)
  })

  // Reads names and commands only, and passes every call on untouched.
  on('tool.call', async ($, e, next) => {
    if (isOn) noteTool(focus, toolText(e as unknown as Record<string, unknown>))
    if (e.tool !== 'AskUserQuestion' && e.tool !== 'ExitPlanMode') return next(e)
    // Claude has a question for the person, which comes before any card.
    isAskingPerson = true
    if (view.kind === 'front' || view.kind === 'offer') show($, { kind: 'none' })
    try {
      return await next(e)
    } finally {
      isAskingPerson = false
    }
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      turnStartedAt = null
      checkTimer?.cancel()
      checkTimer = null
      if (view.kind === 'front' && isBusy) {
        // They just pressed Show answer, and it is on its way.
      } else if (view.kind === 'front' && view.why !== 'asked') {
        // Claude is done, so the card leaves. It isn't rated and may come back later.
        // It counts as passed over only when there was time to read it.
        const hadTime = !e.isAborted && !isWaiting && (await $.clock.now()) - shownAt >= TIME_TO_READ
        show($, { kind: 'none' })
        if (hadTime) await changePace($, afterMissed)
      } else if (view.kind === 'offer') {
        show($, { kind: 'none' })
      } else if (view.kind === 'back') {
        // An open answer stays for one more turn, then goes without a rating.
        const turnsLeft = view.turnsLeft - 1
        show($, turnsLeft > 0 ? { ...view, turnsLeft } : { kind: 'none' })
      } else {
        $.ui.invalidate('ui.render')
      }
    }
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const { isWorking, hasSurvey, isCollapsed, maxRows } = e.props
    const now = view
    isSeen = true
    isHidden = hasSurvey || isCollapsed || maxRows < 5
    if (now.kind === 'none' || hasSurvey || isAskingPerson || isWaiting || maxRows < 5) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    // While Claude is idle a digit is likely the start of a reply, such as "2" to
    // pick Claude's second option, so digits press buttons only while it works.
    const key = (digit: string) => (isWorking ? { hotkey: digit } : {})
    const title = (text: string) => Text({ dimColor: true, children: [text] })
    const row = (children: ReturnType<typeof Button>[]) => Box({ flexDirection: 'row', columnGap: 3, flexWrap: 'wrap', children })
    const strip = (children: ReturnType<typeof Text | typeof Box>[]) => Box({ flexDirection: 'column', children })

    if (now.kind === 'offer') {
      return strip([
        title('Anchrs · While you wait'),
        Text({ bold: true, wrap: 'wrap', children: ['Want a flashcard about your work now and then, while Claude is busy?'] }),
        row([
          Button({ key: 'accept', label: 'Yes, show me one', plain: true, ...key('1'), onPress: () => acceptOffer($) }),
          Button({ key: 'decline', label: 'No thanks', plain: true, ...key('2'), onPress: () => turnOff($) }),
        ]),
      ])
    }
    if (now.kind === 'drafting') return strip([title('Anchrs · Writing a card from this work…')])
    if (now.kind === 'done') {
      return strip([
        title('Anchrs · ' + now.text),
        row([
          Button({ key: 'another', label: 'Another card', plain: true, ...key('1'), onPress: () => showNow($) }),
          Button({ key: 'make', label: 'Make one from this work', plain: true, ...key('2'), onPress: () => draftFromWork($) }),
          Button({ key: 'close', label: 'Close', plain: true, dimColor: true, onPress: () => close($) }),
        ]),
      ])
    }
    if (now.kind === 'draft') {
      const { draft } = now
      return strip([
        title('Anchrs · New card, not saved yet'),
        Text({ bold: true, wrap: 'wrap', children: [draft.front] }),
        Text({ wrap: 'wrap', children: [draft.back] }),
        ...(now.hasFailed ? [Text({ color: 'red', children: ['Couldn’t save the card. Try again.'] })] : []),
        row([
          Button({ key: 'save', label: server === null ? 'Save' : 'Save to Anchrs', plain: true, ...key('1'), onPress: () => saveDraft($, draft, now.key) }),
          // Too late once Save is under way.
          Button({ key: 'discard', label: 'Discard', plain: true, ...key('2'), onPress: () => (isBusy ? undefined : close($)) }),
        ]),
      ])
    }

    const { card } = now
    const label = labelOf(card.topics[0])
    if (now.kind === 'front') {
      const reason = now.why === 'fits' ? ' · fits this work' : now.why === 'due' ? ' · due again' : ''
      return strip([
        title('Anchrs · ' + label + reason),
        Text({ bold: true, wrap: 'wrap', children: [card.front] }),
        row([
          Button({
            key: 'answer',
            label: 'Show answer',
            plain: true,
            ...key('1'),
            onPress: () => reveal($, card),
          }),
          Button({ key: 'not-now', label: 'Not now', plain: true, ...key('2'), onPress: () => notNow($, card) }),
          Button({ key: 'off', label: 'Turn off', plain: true, dimColor: true, onPress: () => turnOff($) }),
        ]),
      ])
    }
    const { retry, opened } = now
    const rating = (name: Rating, label: string, digit: string) =>
      Button({ key: name, label, plain: true, ...key(digit), onPress: () => rate($, card, name, opened) })
    return strip([
      Text({ dimColor: true, wrap: 'wrap', children: [card.front] }),
      Text({ wrap: 'wrap', children: [card.back] }),
      ...(retry
        ? [
            Text({ color: 'red', children: ['That may not have saved.'] }),
            row([
              Button({
                key: 'retry',
                label: 'Try again',
                plain: true,
                ...key('1'),
                onPress: () => rate($, card, retry, opened),
              }),
              Button({ key: 'not-now', label: 'Not now', plain: true, ...key('2'), onPress: () => notNow($, card) }),
            ]),
          ]
        : [row([rating('again', 'Again', '1'), rating('hard', 'Hard', '2'), rating('good', 'Good', '3'), rating('easy', 'Easy', '4')])]),
    ])
  })
}
