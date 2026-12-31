// The cards as Claude Code runs them: a turn starts, a card shows, the learner answers.

import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import { STARTER_CARDS } from '../hooks/cards.ts'

const PLUGIN = 'anchrs'
const NOON = new Date(2026, 11, 28, 12).getTime()
const MINUTE = 60_000

type Setup = {
  saved?: Record<string, unknown>
  anchrs?: (tool: string, args: Record<string, unknown>) => unknown
  isSignedIn?: boolean
  // Never asked whether they want cards.
  isUnasked?: boolean
  // A key that can't be saved, such as when the disk is full.
  cannotSave?: string[]
  // What another session saves under a key, just before this one's first save of it.
  savedElsewhere?: Record<string, unknown>
  // Runs before each save. A save waits for what it returns.
  beforeSave?: (key: string) => Promise<void> | undefined
  draft?: string | Promise<string>
  // The person's last request, as the conversation holds it.
  request?: string
  // Commands that were there before the add-on.
  commands?: { name: string; plugin?: string }[]
}

// The arguments each Anchrs tool takes. Anchrs refuses a call that has any other.
const TAKES: Record<string, string[]> = {
  get_account: ['onboarding'],
  list_flashcards: ['limit', 'after_id', 'deck_id', 'query', 'due_only'],
  get_flashcard: ['id', 'onboarding'],
  submit_review: ['card_id', 'rating', 'onboarding', 'review_version', 'idempotency_key', 'expected_profile_id'],
  create_deck: ['name', 'idempotency_key'],
  create_flashcards: ['deck_id', 'cards', 'onboarding', 'idempotency_key', 'expected_profile_id'],
}

// Answers in Claude Code's place, and keeps what the add-on did.
function world(on: On, setup: Setup = {}) {
  const clock = mock.clock(on, { now: NOON })
  // These people said yes to cards, unless a test says otherwise.
  const saved = new Map<string, unknown>(Object.entries({ ...(setup.isUnasked ? {} : { isOn: true }), ...setup.saved }))
  const toasts: string[] = []
  const calls: { tool: string; args: Record<string, unknown> }[] = []
  const prompts: string[] = []
  const commands = [...(setup.commands ?? [])]
  const versions = new Map<string, number>([...saved.keys()].map(key => [key, 1]))
  const save = (key: string, value: unknown) => {
    saved.set(key, value)
    versions.set(key, (versions.get(key) ?? 0) + 1)
  }
  const elsewhere = new Map(Object.entries(setup.savedElsewhere ?? {}))
  on('store.get', ($, e) => {
    const value = saved.get(e.key)
    return e.isVersioned ? { value, version: versions.get(e.key) ?? 0 } : { value }
  })
  on('store.set', async ($, e) => {
    await setup.beforeSave?.(e.key)
    if (setup.cannotSave?.includes(e.key)) return { deny: 'the disk is full' }
    if (elsewhere.has(e.key)) {
      save(e.key, elsewhere.get(e.key))
      elsewhere.delete(e.key)
    }
    if (e.ifVersion === undefined) {
      save(e.key, e.value)
      return { value: undefined }
    }
    const isSet = e.ifVersion === (versions.get(e.key) ?? 0)
    if (isSet) save(e.key, e.value)
    return { value: { isSet, version: versions.get(e.key) ?? 0 } }
  })
  on('store.keys', () => ({ value: [...saved.keys()] }))
  on('store.delete', ($, e) => {
    saved.delete(e.key)
    return { value: undefined }
  })
  on('command.list', () => ({ value: commands.map(command => ({ description: '', source: 'plugin' as const, ...command })) }))
  on('command.register', ($, e) => {
    commands.push({ name: e.name, plugin: PLUGIN })
    return { value: { command: e.name } }
  })
  // Whoever else answers a command that the add-on leaves alone.
  on('command.run', () => ({ text: 'from another plugin' }))
  on('ui.toast', ($, e) => {
    toasts.push(String(e.text))
    return { value: undefined }
  })
  on('session.start', () => ({ cwd: '/work' }))
  on('session.state', ($, e) => ({ status: e.status }))
  on('turn.start', ($, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('tool.call', () => ({ result: 'ok' }))
  on('session.messages', () => ({
    value: [
      { role: 'user', text: setup.request ?? 'Why did the two workers block each other?', toolUses: [] },
      { role: 'assistant', text: 'They locked the rows in a different order.', toolUses: [] },
    ],
  }))
  on('model.complete', async ($, e) => {
    prompts.push(String(e.prompt))
    return {
      value: {
        isAnswered: true,
        text: (await setup.draft) ?? '{"front": "What prevents a deadlock?", "back": "Lock in the same order."}',
        usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      },
    }
  })
  on('mcp.connect', () => ({
    value:
      setup.isSignedIn === false
        ? { isConnected: false, reason: 'auth', message: 'sign in' }
        : { isConnected: true, server: 'plugin:' + PLUGIN + ':anchrs' },
  }))
  on('mcp.call', async ($, e) => {
    calls.push({ tool: e.tool, args: e.args })
    const isAllowed = Object.keys(e.args).every(name => TAKES[e.tool]?.includes(name))
    const answer = isAllowed ? await setup.anchrs?.(e.tool, e.args) : 'invalid_arguments'
    if (answer === undefined) return { deny: 'the network is down' }
    if (typeof answer === 'string') return { value: { content: [], isError: true, _meta: { error: answer } } }
    return { value: { content: [], isError: false, structuredContent: answer } }
  })
  return { clock, saved, toasts, calls, prompts, commands }
}

const start = { surface: 'terminal', isInteractive: true, cwd: '/work' } as const
const atPrompt = { status: 'waiting', waitingFor: 'permission prompt' } as const
const done = { turnId: 't1', reason: 'answer', answer: 'Done.', durationMs: 1, isAborted: false } as const

// The person types /cards and a word.
function cards(args: string) {
  return { command: 'cards', args, origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 100 } } as const
}

function band(isWorking: boolean) {
  return {
    plugin: PLUGIN,
    component: 'AbovePrompt',
    requestId: 'band',
    surface: 'terminal',
    viewport: { columns: 100, rows: 40, isFullscreen: false },
    props: {
      hasSurvey: false,
      isCollapsed: false,
      isWorking,
      maxRows: 20,
      bodyColumns: 95,
      scroll: { offset: 0, bodyRows: 19 },
      view: { isScrolledBack: false },
    },
  } as const
}

test('a card about the work shows after ten seconds, not before', async ($, on) => {
  const { clock } = world(on)
  await $.session.start(start)
  await $.turn.start({ text: 'Why does kubectl say the pod is not ready?', turnId: 't1' })
  const ui = await $.ui.mount(band(true))
  await clock.advance(9_000)
  expect(await ui.find({ key: 'answer' })).toBeUndefined()
  await clock.advance(6_000)
  expect(await ui.find({ type: 'Text', text: 'Kubernetes · fits this work' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'which one restarts the container' })).toBeDefined()
})

test('nothing shows when no card fits', async ($, on) => {
  const { clock } = world(on)
  await $.session.start(start)
  await $.turn.start({ text: 'Tidy up the wording here', turnId: 't1' })
  const ui = await $.ui.mount(band(true))
  await clock.advance(10 * MINUTE)
  expect(await ui.find({ key: 'answer' })).toBeUndefined()
})

test('the card leaves when Claude finishes', async ($, on) => {
  const { clock } = world(on)
  await $.session.start(start)
  await $.turn.start({ text: 'kubectl', turnId: 't1' })
  const ui = await $.ui.mount(band(true))
  await clock.advance(15_000)
  expect(await ui.find({ key: 'answer' })).toBeDefined()
  await $.turn.complete(done)
  expect(await ui.find({ key: 'answer' })).toBeUndefined()
})

test('a question from Claude hides the card', async ($, on) => {
  const { clock } = world(on)
  await $.session.start(start)
  await $.turn.start({ text: 'kubectl', turnId: 't1' })
  const ui = await $.ui.mount(band(true))
  await clock.advance(15_000)
  await $.tool.call({ tool: 'AskUserQuestion', questions: [] })
  expect(await ui.find({ key: 'answer' })).toBeUndefined()
})

test('no card is used up behind a permission prompt', async ($, on) => {
  const { clock, saved } = world(on)
  await $.session.start(start)
  await $.turn.start({ text: 'kubectl', turnId: 't1' })
  const ui = await $.ui.mount(band(true))
  await clock.advance(5_000)
  await $.session.state(atPrompt)
  await clock.advance(5 * MINUTE)
  expect(saved.get('pace')).toBeUndefined()
  // The wait starts over once they have answered the prompt.
  await $.session.state({ status: 'busy' })
  await clock.advance(9_000)
  expect(await ui.find({ key: 'answer' })).toBeUndefined()
  await clock.advance(6_000)
  expect(await ui.find({ key: 'answer' })).toBeDefined()
})

test('a card makes way for a permission prompt, then comes back', async ($, on) => {
  const { clock, saved } = world(on)
  await $.session.start(start)
  await $.turn.start({ text: 'kubectl', turnId: 't1' })
  const ui = await $.ui.mount(band(true))
  await clock.advance(15_000)
  // Its digits belong to the prompt now.
  await $.session.state(atPrompt)
  expect(await ui.find({ key: 'answer' })).toBeUndefined()
  await clock.advance(MINUTE)
  await $.session.state({ status: 'busy' })
  expect(await ui.find({ key: 'answer' })).toBeDefined()
  // Time behind the prompt was no time to read it, so it isn't one they passed over.
  await $.turn.complete(done)
  expect(saved.get('pace')).toEqual({ day: '2026-12-28', shown: 1, missed: 0, lastAt: NOON + 10_000, notNowAt: 0, isQuiet: false })
})

test('no card is used up while the strip is folded away', async ($, on) => {
  const { clock, saved } = world(on)
  await $.session.start(start)
  const folded = band(true)
  await $.ui.mount({ ...folded, props: { ...folded.props, isCollapsed: true } })
  await $.turn.start({ text: 'kubectl', turnId: 't1' })
  await clock.advance(5 * MINUTE)
  expect(saved.get('pace')).toBeUndefined()
})

test('three cards nobody touches, and the rest of the day is quiet', async ($, on) => {
  const { clock, saved } = world(on)
  await $.session.start(start)
  const ui = await $.ui.mount(band(true))
  for (let turn = 1; turn <= 3; turn += 1) {
    await $.turn.start({ text: 'kubectl', turnId: 't' + turn })
    await clock.advance(40_000)
    expect(await ui.find({ key: 'answer' })).toBeDefined()
    await $.turn.complete({ ...done, turnId: 't' + turn })
    await clock.advance(30 * MINUTE)
  }
  expect((saved.get('pace') as { isQuiet: boolean }).isQuiet).toBe(true)
  await $.turn.start({ text: 'kubectl', turnId: 't4' })
  await clock.advance(5 * MINUTE)
  expect(await ui.find({ key: 'answer' })).toBeUndefined()
})

test('an answer is rated on this computer, with no account', async ($, on) => {
  const { clock, saved, calls } = world(on)
  await $.session.start(start)
  await $.turn.start({ text: 'kubectl', turnId: 't1' })
  const ui = await $.ui.mount(band(true))
  await clock.advance(15_000)
  await ui.press({ key: 'answer' })
  expect(await ui.find({ type: 'Text', text: 'Liveness.' })).toBeDefined()
  await ui.press({ key: 'good' })
  expect(await ui.find({ type: 'Text', text: 'Saved. Back in 3 days.' })).toBeDefined()
  expect((saved.get('progress:starter:k8s-probes') as { days: number }).days).toBe(3)
  expect(calls).toEqual([])
  await clock.advance(12_000)
  expect(await ui.find({ key: 'another' })).toBeUndefined()
})

test('a saved answer is never offered for saving again', async ($, on) => {
  const cannotSave: string[] = []
  const { clock, saved } = world(on, { cannotSave })
  await $.session.start(start)
  await $.turn.start({ text: 'kubectl', turnId: 't1' })
  const ui = await $.ui.mount(band(true))
  await clock.advance(15_000)
  await ui.press({ key: 'answer' })
  // The rating is saved, and then counting the card fails.
  cannotSave.push('pace')
  await ui.press({ key: 'good' })
  expect(await ui.find({ key: 'retry' })).toBeUndefined()
  expect(await ui.find({ type: 'Text', text: 'Saved. Back in 3 days.' })).toBeDefined()
  expect((saved.get('progress:starter:k8s-probes') as { reviews: number }).reviews).toBe(1)
})

test('an answer that was not saved on this computer counts once after a second try', async ($, on) => {
  const cannotSave = ['progress:starter:k8s-probes']
  const { clock, saved } = world(on, { cannotSave })
  await $.session.start(start)
  await $.turn.start({ text: 'kubectl', turnId: 't1' })
  const ui = await $.ui.mount(band(true))
  await clock.advance(15_000)
  await ui.press({ key: 'answer' })
  await ui.press({ key: 'good' })
  cannotSave.pop()
  await ui.press({ key: 'retry' })
  expect(saved.get('progress:starter:k8s-probes')).toEqual({ dueAt: NOON + 15_000 + 3 * 24 * 60 * MINUTE, days: 3, reviews: 1 })
})

test('a card that can’t be counted doesn’t show', async ($, on) => {
  const { clock } = world(on, { cannotSave: ['pace'] })
  await $.session.start(start)
  await $.turn.start({ text: 'kubectl', turnId: 't1' })
  const ui = await $.ui.mount(band(true))
  await clock.advance(5 * MINUTE)
  expect(await ui.find({ key: 'answer' })).toBeUndefined()
})

test('two sessions can’t both show the last card of the day', async ($, on) => {
  const today = { day: '2026-12-28', shown: 11, missed: 0, lastAt: NOON - 60 * MINUTE, notNowAt: 0, isQuiet: false }
  const last = { ...today, shown: 12, lastAt: NOON + 10_000 }
  const { clock, saved } = world(on, { saved: { pace: today }, savedElsewhere: { pace: last } })
  await $.session.start(start)
  await $.turn.start({ text: 'kubectl', turnId: 't1' })
  const ui = await $.ui.mount(band(true))
  await clock.advance(5 * MINUTE)
  expect(await ui.find({ key: 'answer' })).toBeUndefined()
  expect(saved.get('pace')).toEqual(last)
})

test('Not now rests that card for a day, in later sessions too', async ($, on) => {
  const { clock, saved } = world(on)
  await $.session.start(start)
  const ui = await $.ui.mount(band(true))
  await $.turn.start({ text: 'kubectl', turnId: 't1' })
  await clock.advance(15_000)
  await ui.press({ key: 'not-now' })
  const [key] = [...saved.keys()].filter(name => name.startsWith('aside:'))
  expect(saved.get(key ?? '')).toBe(NOON + 15_000 + 24 * 60 * MINUTE)
})

test('a card set aside in an earlier session stays away until its day is over', async ($, on) => {
  const rests = Object.fromEntries(STARTER_CARDS.map(card => ['aside:' + card.key, NOON + 60 * MINUTE]))
  const { clock, saved } = world(on, { saved: { ...rests, 'aside:anchrs:9': NOON - 1 } })
  await $.session.start(start)
  // One that is over is cleared away.
  expect(saved.has('aside:anchrs:9')).toBe(false)
  const ui = await $.ui.mount(band(true))
  await $.turn.start({ text: 'kubectl', turnId: 't1' })
  await clock.advance(50 * MINUTE)
  expect(await ui.find({ key: 'answer' })).toBeUndefined()
  await clock.advance(15 * MINUTE)
  expect(await ui.find({ key: 'answer' })).toBeDefined()
})

test('a card answered or set aside in another open session doesn’t show here', async ($, on) => {
  const { clock, saved } = world(on)
  await $.session.start(start)
  for (const card of STARTER_CARDS) {
    saved.set('aside:' + card.key, NOON + 24 * 60 * MINUTE)
    saved.set('progress:' + card.key, { dueAt: NOON + 24 * 60 * MINUTE, days: 1, reviews: 1 })
  }
  const ui = await $.ui.mount(band(true))
  await $.turn.start({ text: 'kubectl', turnId: 't1' })
  await clock.advance(30 * MINUTE)
  expect(await ui.find({ key: 'answer' })).toBeUndefined()
  expect(saved.get('pace')).toBeUndefined()
})

test('an answer never replaces one that another open session saved first', async ($, on) => {
  const { clock, saved } = world(on)
  await $.session.start(start)
  const ui = await $.ui.mount(band(true))
  await $.command.run(cards(''))
  await ui.press({ key: 'answer' })
  const first = { dueAt: NOON + 7 * 24 * 60 * MINUTE, days: 7, reviews: 1 }
  for (const card of STARTER_CARDS) saved.set('progress:' + card.key, first)
  await ui.press({ key: 'good' })
  expect(await ui.find({ type: 'Text', text: 'The first answer stands' })).toBeDefined()
  for (const card of STARTER_CARDS) expect(saved.get('progress:' + card.key)).toEqual(first)
  // And /cards doesn't offer a card that was answered there.
  await $.command.run(cards(''))
  expect(await ui.find({ type: 'Text', text: 'No more cards right now' })).toBeDefined()
  // Once it is due, this session goes on from that answer.
  await clock.advance(8 * 24 * 60 * MINUTE)
  await $.command.run(cards(''))
  await ui.press({ key: 'answer' })
  await ui.press({ key: 'good' })
  expect([...saved.values()].filter(value => (value as { reviews?: number }).reviews === 2)).toHaveLength(1)
})

test('an answer that another open session saves at the same moment stands', async ($, on) => {
  const first = { dueAt: NOON + 7 * 24 * 60 * MINUTE, days: 7, reviews: 1 }
  const everyCard = Object.fromEntries(STARTER_CARDS.map(card => ['progress:' + card.key, first]))
  const { saved } = world(on, { savedElsewhere: everyCard })
  await $.session.start(start)
  const ui = await $.ui.mount(band(true))
  await $.command.run(cards(''))
  await ui.press({ key: 'answer' })
  await ui.press({ key: 'again' })
  expect(await ui.find({ type: 'Text', text: 'The first answer stands' })).toBeDefined()
  expect([...saved].filter(([key]) => key.startsWith('progress:')).map(([, value]) => value)).toEqual([first])
})

test('a card that was being counted when they turned cards off stays away', async ($, on) => {
  let isSaving = () => {}
  let save = () => {}
  const saving = new Promise<void>(resolve => (isSaving = resolve))
  const saves = new Promise<void>(resolve => (save = resolve))
  const { clock } = world(on, {
    beforeSave: key => {
      if (key !== 'pace') return undefined
      isSaving()
      return saves
    },
  })
  await $.session.start(start)
  await $.turn.start({ text: 'kubectl', turnId: 't1' })
  const ui = await $.ui.mount(band(true))
  const waiting = clock.advance(15_000)
  await saving
  await $.command.run(cards('off'))
  save()
  await waiting
  await clock.advance(1)
  expect(await ui.find({ key: 'answer' })).toBeUndefined()
})

test('Turn off and on in one session hold in the others that are open', async ($, on) => {
  const { clock, saved } = world(on)
  await $.session.start(start)
  const ui = await $.ui.mount(band(true))
  await $.turn.start({ text: 'kubectl', turnId: 't1' })
  saved.set('isOn', false)
  await clock.advance(MINUTE)
  expect(await ui.find({ key: 'answer' })).toBeUndefined()
  await $.turn.complete(done)
  saved.set('isOn', true)
  await $.turn.start({ text: 'kubectl', turnId: 't2' })
  await clock.advance(15_000)
  expect(await ui.find({ key: 'answer' })).toBeDefined()
})

test('leaves /cards to a plugin or command that already has it', async ($, on) => {
  const { commands, toasts } = world(on, { commands: [{ name: 'cards', plugin: 'poker' }] })
  await $.session.start(start)
  expect(commands.map(command => command.name)).toEqual(['cards', 'anchrs-cards'])
  const ui = await $.ui.mount(band(false))
  expect((await $.command.run(cards('off'))).text).toBe('from another plugin')
  expect(toasts).toEqual([])
  await $.command.run({ ...cards(''), command: 'anchrs-cards' })
  expect(await ui.find({ key: 'answer' })).toBeDefined()
  await $.command.run({ ...cards('off'), command: 'anchrs-cards' })
  expect(toasts).toEqual(['Cards are off. Type /anchrs-cards on to bring them back.'])
})

test('takes neither name, and offers nothing, where both are taken', async ($, on) => {
  const taken = [
    { name: 'cards', plugin: 'poker' },
    { name: 'anchrs-cards' },
  ]
  const { clock, commands, saved } = world(on, { isUnasked: true, commands: taken })
  await $.session.start(start)
  expect(commands).toEqual(taken)
  await $.turn.start({ text: 'kubectl', turnId: 't1' })
  const ui = await $.ui.mount(band(true))
  await clock.advance(MINUTE)
  expect(await ui.find({ key: 'accept' })).toBeUndefined()
  expect(saved.size).toBe(0)
})

test('gives /cards up to a plugin that takes it later', async ($, on) => {
  const { commands, toasts } = world(on)
  await $.session.start(start)
  commands.splice(0, commands.length, { name: 'cards', plugin: 'poker' })
  expect((await $.command.run(cards('off'))).text).toBe('from another plugin')
  expect(toasts).toEqual([])
})

test('digits press buttons only while Claude works', async ($, on) => {
  const { clock } = world(on)
  await $.session.start(start)
  await $.turn.start({ text: 'kubectl', turnId: 't1' })
  const working = await $.ui.mount(band(true))
  await clock.advance(15_000)
  await working.press({ key: 'answer' })
  expect((await working.find({ key: 'good' }))?.props['hotkey']).toBe('3')
  await working.unmount()
  await $.turn.complete(done)
  const idle = await $.ui.mount(band(false))
  expect(await idle.find({ key: 'good' })).toBeDefined()
  expect((await idle.find({ key: 'good' }))?.props['hotkey']).toBeUndefined()
})

test('Turn off holds, in this session and the next', async ($, on) => {
  const { clock, saved, toasts } = world(on)
  await $.session.start(start)
  await $.turn.start({ text: 'kubectl', turnId: 't1' })
  const ui = await $.ui.mount(band(true))
  await clock.advance(15_000)
  await ui.press({ key: 'off' })
  expect(saved.get('isOn')).toBe(false)
  expect(toasts).toHaveLength(1)
  await $.session.start(start)
  await $.turn.start({ text: 'kubectl', turnId: 't2' })
  await clock.advance(60 * MINUTE)
  expect(await ui.find({ key: 'answer' })).toBeUndefined()
})

test('Anchrs is not contacted until the person connects it', async ($, on) => {
  const { clock, calls } = world(on, { anchrs: () => ({}) })
  await $.session.start(start)
  await $.turn.start({ text: 'kubectl', turnId: 't1' })
  await clock.advance(5 * MINUTE)
  expect(calls).toEqual([])
})

const ACCOUNT = { id: 'profile-1' }
// A plain text card, with every field that Anchrs sends for one.
const CARD = {
  id: 7,
  question: 'What does kubectl drain do?',
  answer: 'It moves pods off a node.',
  mnemonic: null,
  import_content: {},
  truncated_fields: [],
  deck: { id: 3, title: 'Interviews' },
  due_for_review: true,
  availability: { status: 'available' },
  latest_review: null,
  created_at: '2026-12-01T10:00:00Z',
  updated_at: '2026-12-01T10:00:00Z',
  web_url: 'https://anchrs.com/exams/3/flashcards',
}
const DUE = { flashcards: [CARD] }
const opened = (changes: Record<string, unknown> = {}) => ({
  flashcard: { ...CARD, review_version: 'v1', ...changes },
})

test('a connected learner sees their own due card, and the rating is saved in Anchrs', async ($, on) => {
  const { clock, calls, toasts } = world(on, {
    anchrs: tool =>
      ({
        get_account: ACCOUNT,
        list_flashcards: DUE,
        get_flashcard: opened(),
        submit_review: { due_at: new Date(NOON + 4 * 24 * 60 * MINUTE).toISOString() },
      })[tool],
  })
  await $.session.start(start)
  await $.command.run(cards('connect'))
  expect(toasts).toEqual(['Anchrs is connected. 1 due card is ready to study here.'])
  await $.turn.start({ text: 'Why does the secret kubectl drain of prod-7 hang?', turnId: 't1' })
  const ui = await $.ui.mount(band(true))
  await clock.advance(15_000)
  await ui.press({ key: 'answer' })
  await ui.press({ key: 'hard' })
  expect(await ui.find({ type: 'Text', text: 'Saved. Back in 4 days.' })).toBeDefined()
  const { idempotency_key: key, ...sent } = calls.at(-1)?.args ?? {}
  expect(sent).toEqual({ card_id: 7, rating: 2, review_version: 'v1', expected_profile_id: 'profile-1' })
  expect(String(key).startsWith('claude-code-cards:7:')).toBe(true)
  // Nothing of the request ever goes to Anchrs.
  expect(JSON.stringify(calls)).not.toContain('prod-7')
})

test('a rating that may not have arrived is sent again exactly as it was', async ($, on) => {
  let tries = 0
  const { clock, calls } = world(on, {
    anchrs: tool => {
      if (tool === 'submit_review') return (tries += 1) === 1 ? undefined : { due_at: new Date(NOON).toISOString() }
      if (tool === 'get_flashcard') return opened({ review_version: 'v' + tries })
      return tool === 'get_account' ? ACCOUNT : DUE
    },
  })
  await $.session.start(start)
  await $.command.run(cards('connect'))
  await $.turn.start({ text: 'kubectl drain', turnId: 't1' })
  const ui = await $.ui.mount(band(true))
  await clock.advance(15_000)
  await ui.press({ key: 'answer' })
  await ui.press({ key: 'easy' })
  expect(await ui.find({ key: 'easy' })).toBeUndefined()
  await ui.press({ key: 'retry' })
  const sent = calls.filter(call => call.tool === 'submit_review')
  expect(sent).toHaveLength(2)
  expect(sent[1]).toEqual(sent[0])
})

test('each time an answer is opened, its rating has a key of its own', async ($, on) => {
  // The same card can be open in two sessions. Anchrs then has to see two
  // answers, and refuse the later one because the card has changed.
  const { calls } = world(on, {
    anchrs: tool =>
      ({ get_account: ACCOUNT, list_flashcards: DUE, get_flashcard: opened(), submit_review: 'stale_review' })[tool],
  })
  await $.session.start(start)
  const ui = await $.ui.mount(band(true))
  for (const rating of ['good', 'easy']) {
    await $.command.run(cards('connect'))
    await $.command.run(cards(''))
    await ui.press({ key: 'answer' })
    await ui.press({ key: rating })
    expect(await ui.find({ type: 'Text', text: 'this answer wasn’t saved' })).toBeDefined()
  }
  const [first, second] = calls.filter(call => call.tool === 'submit_review').map(call => call.args['idempotency_key'])
  expect(first).toBeDefined()
  expect(second).toBeDefined()
  expect(second === first).toBe(false)
})

test('finds the cards that fit the strip behind a page of cards that don’t', async ($, on) => {
  const { calls, toasts } = world(on, {
    anchrs: (tool, args) =>
      tool === 'get_account'
        ? ACCOUNT
        : args['after_id'] === 6
          ? { ...DUE, next_after_id: null }
          : { flashcards: [{ ...CARD, id: 6, answer: 'long '.repeat(200) }], next_after_id: 6 },
  })
  await $.session.start(start)
  await $.command.run(cards('connect'))
  expect(toasts).toEqual(['Anchrs is connected. 1 due card is ready to study here.'])
  expect(calls.filter(call => call.tool === 'list_flashcards')).toHaveLength(2)
})

test('stops reading a very long queue', async ($, on) => {
  const { calls } = world(on, {
    anchrs: tool => (tool === 'get_account' ? ACCOUNT : { flashcards: [], next_after_id: 6 }),
  })
  await $.session.start(start)
  await $.command.run(cards('connect'))
  expect(calls.filter(call => call.tool === 'list_flashcards')).toHaveLength(10)
})

test('the answer shown is the card as it stands in Anchrs now', async ($, on) => {
  const { clock } = world(on, {
    anchrs: tool => ({ get_account: ACCOUNT, list_flashcards: DUE, get_flashcard: opened({ answer: 'It evicts the pods and cordons the node.' }) })[tool],
  })
  await $.session.start(start)
  await $.command.run(cards('connect'))
  await $.turn.start({ text: 'kubectl drain', turnId: 't1' })
  const ui = await $.ui.mount(band(true))
  await clock.advance(15_000)
  await ui.press({ key: 'answer' })
  expect(await ui.find({ type: 'Text', text: 'cordons the node' })).toBeDefined()
})

for (const [what, changes] of [
  ['was reviewed elsewhere', { due_for_review: false }],
  ['has a new question', { question: 'What does kubectl cordon do?' }],
] as const) {
  test('a card that ' + what + ' since the list was read can’t be rated', async ($, on) => {
    const { clock, calls } = world(on, {
      anchrs: tool => ({ get_account: ACCOUNT, list_flashcards: DUE, get_flashcard: opened(changes) })[tool],
    })
    await $.session.start(start)
    await $.command.run(cards('connect'))
    await $.turn.start({ text: 'kubectl drain', turnId: 't1' })
    const ui = await $.ui.mount(band(true))
    await clock.advance(15_000)
    await ui.press({ key: 'answer' })
    expect(await ui.find({ key: 'good' })).toBeUndefined()
    expect(calls.filter(call => call.tool === 'submit_review')).toEqual([])
  })
}

test('an answer that is still on its way when Claude finishes comes up all the same', async ($, on) => {
  let arrive = () => {}
  const { clock, saved } = world(on, {
    anchrs: tool =>
      tool === 'get_account'
        ? ACCOUNT
        : tool === 'get_flashcard'
          ? new Promise(resolve => {
              arrive = () => resolve(opened())
            })
          : DUE,
  })
  await $.session.start(start)
  await $.command.run(cards('connect'))
  await $.turn.start({ text: 'kubectl', turnId: 't1' })
  const ui = await $.ui.mount(band(true))
  await clock.advance(MINUTE)
  const pressing = ui.press({ key: 'answer' })
  await clock.advance(1_000)
  await $.turn.complete(done)
  arrive()
  await pressing
  expect(await ui.find({ key: 'good' })).toBeDefined()
  expect((saved.get('pace') as { missed: number }).missed).toBe(0)
})

test('an answer that arrives late stays away once the card is closed or replaced', async ($, on) => {
  let arrive = () => {}
  const { clock } = world(on, {
    anchrs: tool =>
      tool === 'get_account'
        ? ACCOUNT
        : tool === 'get_flashcard'
          ? new Promise(resolve => {
              arrive = () => resolve(opened())
            })
          : DUE,
  })
  await $.session.start(start)
  await $.command.run(cards('connect'))
  const ui = await $.ui.mount(band(true))
  for (const leave of ['off', 'not-now', 'another']) {
    await $.command.run(cards('on'))
    await $.command.run(cards(''))
    const pressing = ui.press({ key: 'answer' })
    await clock.advance(1_000)
    if (leave === 'another') await $.command.run(cards(''))
    else await ui.press({ key: leave })
    arrive()
    await pressing
    expect(await ui.find({ key: 'good' })).toBeUndefined()
    if (leave === 'not-now') await clock.advance(25 * 60 * MINUTE)
  }
})

test('a draft that arrives after Turn off stays away', async ($, on) => {
  let arrive = () => {}
  world(on, {
    draft: new Promise(resolve => {
      arrive = () => resolve('{"front": "What prevents a deadlock?", "back": "Lock in the same order."}')
    }),
  })
  await $.session.start(start)
  const ui = await $.ui.mount(band(true))
  const making = $.command.run(cards('make'))
  await $.command.run(cards('off'))
  arrive()
  await making
  expect(await ui.find({ key: 'save' })).toBeUndefined()
  expect(await ui.find({ type: 'Text' })).toBeUndefined()
})

test('they hear how saving a draft went, even after moving on', async ($, on) => {
  let arrive = (_: unknown) => {}
  const { clock, toasts } = world(on, {
    anchrs: tool =>
      tool === 'get_account'
        ? ACCOUNT
        : tool === 'create_deck'
          ? { deck: { id: 1 } }
          : tool === 'create_flashcards'
            ? new Promise(resolve => {
                arrive = resolve
              })
            : { flashcards: [] },
  })
  await $.session.start(start)
  await $.command.run(cards('connect'))
  const ui = await $.ui.mount(band(true))
  for (const answer of [{ created_count: 1 }, 'temporarily_unavailable']) {
    await $.command.run(cards('make'))
    const saving = ui.press({ key: 'save' })
    await clock.advance(1_000)
    // Discard comes too late: the card is on its way to Anchrs.
    await ui.press({ key: 'discard' })
    expect(await ui.find({ key: 'save' })).toBeDefined()
    await $.command.run(cards(''))
    arrive(answer)
    await saving
    expect(await ui.find({ key: 'answer' })).toBeDefined()
  }
  expect(toasts.slice(1)).toEqual([
    'Saved to your Anchrs deck “From Claude Code”.',
    'Your new card wasn’t saved. Its question was: What prevents a deadlock?',
  ])
})

test('a different account never gets the rating', async ($, on) => {
  const { clock, saved } = world(on, {
    anchrs: tool =>
      ({ get_account: ACCOUNT, list_flashcards: DUE, get_flashcard: opened(), submit_review: 'account_mismatch' })[tool],
  })
  await $.session.start(start)
  await $.command.run(cards('connect'))
  await $.turn.start({ text: 'kubectl drain', turnId: 't1' })
  const ui = await $.ui.mount(band(true))
  await clock.advance(15_000)
  await ui.press({ key: 'answer' })
  await ui.press({ key: 'good' })
  expect(await ui.find({ type: 'Text', text: 'signed in to another account' })).toBeDefined()
  expect([...saved.keys()].filter(key => key.startsWith('progress:'))).toEqual([])
})

test('connecting without a sign-in says what to do', async ($, on) => {
  const { toasts } = world(on, { isSignedIn: false })
  await $.session.start(start)
  await $.command.run(cards('connect'))
  expect(toasts[0]).toContain('/mcp')
})

test('a card is drafted only when asked, and saved only on Save', async ($, on) => {
  const { clock, saved, prompts } = world(on)
  await $.session.start(start)
  await $.turn.start({ text: 'kubectl', turnId: 't1' })
  await clock.advance(20_000)
  expect(prompts).toEqual([])
  const ui = await $.ui.mount(band(true))
  await $.command.run(cards('make'))
  expect(prompts).toHaveLength(1)
  expect(await ui.find({ type: 'Text', text: 'What prevents a deadlock?' })).toBeDefined()
  expect([...saved.keys()].filter(key => key.startsWith('mine:'))).toEqual([])
  await ui.press({ key: 'save' })
  expect([...saved.keys()].filter(key => key.startsWith('mine:'))).toHaveLength(1)
})

test('a drafted card goes to the learner’s Anchrs deck once they are connected', async ($, on) => {
  const { calls } = world(on, {
    anchrs: (tool, args) => {
      if (tool === 'create_deck') return { deck: { id: args['idempotency_key'] === 'claude-code-cards:deck:1' ? 1 : 2 } }
      if (tool === 'create_flashcards') {
        // The first deck was deleted on the website.
        if (args['deck_id'] === 1) return 'record_not_found'
        return { created_count: 1 }
      }
      return tool === 'get_account' ? ACCOUNT : { flashcards: [] }
    },
  })
  await $.session.start(start)
  await $.command.run(cards('connect'))
  const ui = await $.ui.mount(band(true))
  await $.command.run(cards('make'))
  expect(await ui.find({ type: 'Button', text: 'Save to Anchrs' })).toBeDefined()
  await ui.press({ key: 'save' })
  expect(await ui.find({ type: 'Text', text: 'Saved to your Anchrs deck' })).toBeDefined()
  expect(calls.at(-1)?.args['deck_id']).toBe(2)
})

test('a drafted card gets past every deck they deleted, over more than one press', async ($, on) => {
  // Twelve decks were made and deleted from another computer.
  const numberOf = (key: unknown) => Number(String(key).split(':').at(-1))
  const { calls, saved } = world(on, {
    anchrs: (tool, args) => {
      if (tool === 'create_deck') {
        const number = numberOf(args['idempotency_key'])
        return number <= 12 ? 'record_not_found' : { deck: { id: number } }
      }
      if (tool === 'create_flashcards') return { created_count: 1 }
      return tool === 'get_account' ? ACCOUNT : { flashcards: [] }
    },
  })
  await $.session.start(start)
  await $.command.run(cards('connect'))
  const ui = await $.ui.mount(band(true))
  await $.command.run(cards('make'))
  await ui.press({ key: 'save' })
  expect(calls.filter(call => call.tool === 'create_deck')).toHaveLength(10)
  expect(saved.get('deckNumber')).toBe(11)
  await ui.press({ key: 'save' })
  expect(await ui.find({ type: 'Text', text: 'Saved to your Anchrs deck' })).toBeDefined()
  expect(calls.filter(call => call.tool === 'create_flashcards')).toHaveLength(1)
  expect(calls.at(-1)?.args['deck_id']).toBe(13)
  expect(saved.get('deckNumber')).toBe(13)
})

test('a drafted card never lands in another account', async ($, on) => {
  let reads = 0
  const { calls, saved } = world(on, {
    anchrs: tool => (tool === 'get_account' ? { id: (reads += 1) === 1 ? 'profile-1' : 'profile-2' } : { flashcards: [] }),
  })
  await $.session.start(start)
  await $.command.run(cards('connect'))
  const ui = await $.ui.mount(band(true))
  await $.command.run(cards('make'))
  await ui.press({ key: 'save' })
  expect(calls.filter(call => call.tool.startsWith('create_'))).toEqual([])
  // The draft is still there, and the second press keeps it on this computer.
  await ui.press({ key: 'save' })
  expect([...saved.keys()].filter(key => key.startsWith('mine:'))).toHaveLength(1)
})

test('/cards shows a card at once, even while Claude is idle', async ($, on) => {
  world(on)
  await $.session.start(start)
  const ui = await $.ui.mount(band(false))
  await $.command.run(cards(''))
  expect(await ui.find({ key: 'answer' })).toBeDefined()
})

// Neither app counts as interactive, and a first message can come before it draws.
for (const surface of ['desktop', 'vscode'] as const) {
  test('a card shows and can be answered in ' + surface, async ($, on) => {
    const { clock, saved } = world(on)
    await $.session.start({ ...start, surface: null, isInteractive: false })
    await $.turn.start({ text: 'Why does kubectl say the pod is not ready?', turnId: 't1' })
    const ui = await $.ui.mount({ ...band(true), surface })
    await clock.advance(15_000)
    expect(await ui.find({ type: 'Text', text: 'Kubernetes · fits this work' })).toBeDefined()
    await ui.press({ key: 'answer' })
    await ui.press({ key: 'good' })
    expect([...saved.keys()].some(key => key.startsWith('progress:'))).toBe(true)
  })
}

test('a connected account is read once the desktop app draws the strip', async ($, on) => {
  const { clock, calls } = world(on, { saved: { isConnecting: true }, anchrs: () => ({}) })
  await $.session.start({ ...start, surface: null, isInteractive: false })
  await $.turn.start({ text: 'Tidy up the wording here', turnId: 't1' })
  expect(calls).toEqual([])
  await $.ui.mount({ ...band(true), surface: 'desktop' })
  await clock.advance(15_000)
  expect(calls.some(call => call.tool === 'get_account')).toBe(true)
})

test('a run with nobody watching shows and saves nothing', async ($, on) => {
  const { clock, saved, calls } = world(on, { saved: { isConnecting: true } })
  await $.session.start({ ...start, surface: null, isInteractive: false })
  await $.turn.start({ text: 'kubectl', turnId: 't1' })
  await clock.advance(5 * MINUTE)
  await $.turn.complete(done)
  expect([...saved.keys()].filter(key => key !== 'isOn')).toEqual(['isConnecting'])
  expect(calls).toEqual([])
})

// --- Before they said yes ----------------------------------------------------

const unasked = { isUnasked: true }
const work = { text: 'Why does kubectl say the pod is not ready?', turnId: 't1' }

test('it asks once, late in a long turn, and shows no card before the yes', async ($, on) => {
  const { clock, saved } = world(on, unasked)
  await $.session.start(start)
  await $.turn.start(work)
  const ui = await $.ui.mount(band(true))
  await clock.advance(25_000)
  expect(await ui.find({ key: 'accept' })).toBeUndefined()
  await clock.advance(10_000)
  expect(await ui.find({ key: 'accept' })).toBeDefined()
  await $.turn.complete(done)
  expect(await ui.find({ key: 'accept' })).toBeUndefined()
  await $.turn.start({ ...work, turnId: 't2' })
  await clock.advance(60 * MINUTE)
  expect(await ui.find({ key: 'accept' })).toBeUndefined()
  expect(await ui.find({ key: 'answer' })).toBeUndefined()
  expect([...saved.keys()]).toEqual(['isOffered'])
})

test('a yes shows a card about the request at once, and later sessions stay on', async ($, on) => {
  const { clock, saved } = world(on, { ...unasked, isSignedIn: false, request: 'Why does this hit a deadlock in Postgres?' })
  await $.session.start(start)
  await $.turn.start({ text: 'Please fix this', turnId: 't1' })
  const ui = await $.ui.mount(band(true))
  await clock.advance(35_000)
  await ui.press({ key: 'accept' })
  expect(await ui.find({ key: 'answer' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: 'Transactions' })).toBeDefined()
  expect(saved.get('isOn')).toBe(true)
})

test('turning the cards off while Anchrs still connects keeps them off', async ($, on) => {
  let answer = (_: unknown) => {}
  const slow = new Promise(resolve => (answer = resolve))
  const { clock, saved } = world(on, { ...unasked, anchrs: () => slow })
  await $.session.start(start)
  await $.turn.start(work)
  const ui = await $.ui.mount(band(true))
  await clock.advance(35_000)
  const accepting = ui.press({ key: 'accept' })
  await clock.advance(1_000)
  await $.command.run(cards('off'))
  answer({})
  await accepting
  expect(await ui.find({ key: 'answer' })).toBeUndefined()
  expect(saved.get('isOn')).toBe(false)
})

test('a no turns the cards off for good', async ($, on) => {
  const { clock, saved } = world(on, unasked)
  await $.session.start(start)
  await $.turn.start(work)
  const ui = await $.ui.mount(band(true))
  await clock.advance(35_000)
  await ui.press({ key: 'decline' })
  expect(saved.get('isOn')).toBe(false)
  await clock.advance(60 * MINUTE)
  expect(await ui.find({ key: 'accept' })).toBeUndefined()
  expect(await ui.find({ key: 'answer' })).toBeUndefined()
})

test('/cards on is a yes too', async ($, on) => {
  const { clock } = world(on, unasked)
  await $.session.start(start)
  await $.command.run(cards('on'))
  await $.turn.start(work)
  const ui = await $.ui.mount(band(true))
  await clock.advance(15_000)
  expect(await ui.find({ key: 'answer' })).toBeDefined()
})

test('the offer waits for a permission prompt too', async ($, on) => {
  const { clock, saved } = world(on, unasked)
  await $.session.start(start)
  await $.turn.start(work)
  const ui = await $.ui.mount(band(true))
  await $.session.state(atPrompt)
  await clock.advance(5 * MINUTE)
  expect(saved.size).toBe(0)
  await $.session.state({ status: 'busy' })
  await clock.advance(35_000)
  expect(await ui.find({ key: 'accept' })).toBeDefined()
})

test('nothing reaches Anchrs before the yes', async ($, on) => {
  const { clock, calls } = world(on, { ...unasked, anchrs: () => ({}) })
  await $.session.start(start)
  await $.turn.start(work)
  const ui = await $.ui.mount(band(true))
  await clock.advance(35_000)
  expect(calls).toEqual([])
  await ui.press({ key: 'accept' })
  expect(calls.some(call => call.tool === 'get_account')).toBe(true)
})
