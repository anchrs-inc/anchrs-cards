// Works out what the developer is working on from the words of their request,
// file names and commands. Everything here runs on their computer: nothing in
// this file can reach the network, a file or a model.

export type Focus = {
  // How strongly each topic shows up in the work, newest turns first.
  weights: Record<string, number>
  // What this turn's tool calls already added, so one long turn can't drown out the request.
  fromTools: Record<string, number>
  // The words of the latest request, for matching a card's own words.
  words: string[]
}

export type Topic = { id: string; label: string; test: RegExp }

// A topic counts from a request at once, and from tools only when they repeat it.
const FROM_REQUEST = 3
const FROM_TOOL = 1
const MOST_FROM_TOOLS = 3
const FADE = 0.5
const FORGET_BELOW = 0.4

export const TOPICS: readonly Topic[] = [
  { id: 'git', label: 'Git', test: /\bgit (?:rebase|merge|cherry-pick|reset|revert|bisect|stash|reflog)\b|\brebas(?:e|ing)\b|\bmerge conflicts?\b/i },
  { id: 'sql', label: 'SQL', test: /\.sql\b|\bsql\b|\bpostgres(?:ql)?\b|\bpsql\b|\bmysql\b|\bsqlite\b|\bselect .+ from\b/i },
  { id: 'indexes', label: 'Database indexes', test: /\b(?:database|composite|partial|covering|missing|unique|db|b-?tree) index(?:es)?\b|\bcreate index\b|\bexplain analyze\b|\bslow quer(?:y|ies)\b|\bn\+1\b/i },
  { id: 'transactions', label: 'Transactions', test: /\b(?:db|database|sql|nested) transactions?\b|\bin (?:a|one|the same) transaction\b|\btransaction (?:block|isolation|rollback)s?\b|\bdeadlocks?\b|\bisolation level\b|\brow lock(?:s|ing)?\b|\brace conditions?\b|\bidempoten(?:t|cy)\b/i },
  { id: 'migrations', label: 'Database migrations', test: /\bmigrations?\b|\bdb\/migrate\b|\balembic\b|\bbackfill(?:s|ing)?\b/i },
  { id: 'caching', label: 'Caching', test: /\bcach(?:e|es|ed|ing)\b|\bredis\b|\bmemcached?\b|\bcdn\b|\betag\b/i },
  { id: 'queues', label: 'Queues', test: /\b(?:message|job|task) queues?\b|\bkafka\b|\brabbitmq\b|\bsqs\b|\bsidekiq\b|\bcelery\b|\bbackground jobs?\b|\bdead.letter\b/i },
  { id: 'distributed', label: 'Distributed systems', test: /\bdistributed\b|\breplica(?:s|tion)?\b|\bshard(?:s|ing)?\b|\bconsensus\b|\braft\b|\beventual(?:ly)? consisten(?:t|cy)\b|\bmicroservices?\b|\brate.limit(?:s|er|ing)?\b|\bload balanc(?:er|ing)\b/i },
  { id: 'http', label: 'HTTP', test: /\bhttps?\b(?!:\/\/)|\bstatus codes?\b|\brest(?:ful)? api\b|\bcors\b|\bapi endpoints?\b|\bwebhooks?\b|\b(?:PUT|PATCH) requests?\b|\bcurl\b/i },
  { id: 'security', label: 'Security', test: /\bauth(?:entication|orization|n|z)?\b|\boauth\b|\bjwts?\b|\bcsrf\b|\bxss\b|\bsql injection\b|\bpassword hash(?:es|ing)?\b|\bsession cookies?\b|\bvulnerabilit(?:y|ies)\b/i },
  { id: 'react', label: 'React', test: /\breact\b|\.(?:tsx|jsx)\b|\buse(?:State|Effect|Memo|Callback|Ref)\b|\bre-?render(?:s|ing)?\b|\bnext\.?js\b/i },
  { id: 'typescript', label: 'TypeScript', test: /\btypescript\b|\.tsx?\b|\btsc\b|\btsconfig\b|\bgenerics?\b/i },
  { id: 'javascript', label: 'JavaScript', test: /\bjavascript\b|\.(?:m|c)?js\b|\bnode\.?js\b|\bnpm\b|\bunhandled promise\b|\bpromise\.(?:all|race|any)\b|\basync\/await\b|\bevent loop\b/i },
  { id: 'css', label: 'CSS', test: /\bcss\b|\.s?css\b|\bflexbox\b|\btailwind\b|\bz-index\b|\bstylesheet\b/i },
  { id: 'python', label: 'Python', test: /\bpython3?\b|\.py\b|\bpytest\b|\bdjango\b|\bfastapi\b|\bflask\b/i },
  { id: 'ruby', label: 'Ruby', test: /\bruby\b|\.rb\b|\brails\b|\brspec\b|\bactive ?record\b/i },
  { id: 'go', label: 'Go', test: /\bgolang\b|\.go\b|\bgoroutines?\b|\bgo (?:test|build|mod|vet)\b/i },
  { id: 'rust', label: 'Rust', test: /\brust\b|\.rs\b|\bcargo\b|\bborrow checker\b/i },
  { id: 'swift', label: 'Swift', test: /\bswift(?:ui)?\b|\.swift\b|\bxcode(?:build)?\b/i },
  { id: 'docker', label: 'Docker', test: /\bdocker(?:file|-compose)?\b|\bcontainer images?\b|\bpodman\b/i },
  { id: 'kubernetes', label: 'Kubernetes', test: /\bkubernetes\b|\bk8s\b|\bkubectl\b|\bhelm\b/i },
  { id: 'testing', label: 'Testing', test: /\bunit tests?\b|\bflaky\b|\bmock(?:s|ing)?\b|\btest coverage\b|\bintegration tests?\b|[._-](?:test|spec)\.\w+\b|\b(?:jest|vitest|pytest|rspec)\b/i },
  { id: 'algorithms', label: 'Algorithms', test: /\balgorithms?\b|\bbig.?o\b|\btime complexity\b|\bbinary search\b|\brecursi(?:on|ve)\b|\bdynamic programming\b|\bhash ?(?:map|table)s?\b|\bleetcode\b|\bsort(?:ing)? algorithm\b/i },
  { id: 'shell', label: 'Shell', test: /\bbash\b|\.sh\b|\bshell scripts?\b|\bcron(?:tab)?\b|\bxargs\b|\bawk\b/i },
  { id: 'observability', label: 'Observability', test: /\bobservability\b|\btracing\b|\bp9[59]\b|\blatency\b|\bprometheus\b|\bgrafana\b|\bdatadog\b/i },
]

const LABELS = new Map(TOPICS.map(topic => [topic.id, topic.label]))

export function labelOf(topicId: string | undefined): string {
  return (topicId !== undefined && LABELS.get(topicId)) || 'Your cards'
}

// A pasted log or file would match everything, so only the start of a text counts.
const MOST_TEXT = 4000

export function topicsOf(text: string): string[] {
  const start = text.slice(0, MOST_TEXT)
  return TOPICS.filter(topic => topic.test.test(start)).map(topic => topic.id)
}

export function newFocus(): Focus {
  return { weights: {}, fromTools: {}, words: [] }
}

// Words that say nothing about the subject.
const COMMON = new Set(
  ('about above after again against another because before being below between could doing during every ' +
    'first found given going having instead maybe might never other please really right should since some ' +
    'something still their there these thing things think those through under until using wants what when ' +
    'where which while with without would write wrote yours make made need needs update change changes ' +
    'fixes fixed adding added remove removed check looks look file files code line lines function method ' +
    'class value values return returns number string called calls does works working tests test user users').split(' '),
)

export function wordsOf(text: string): string[] {
  const found = text.slice(0, MOST_TEXT).toLowerCase().match(/[a-z][a-z0-9+#-]{3,}/g) ?? []
  return [...new Set(found.filter(word => !COMMON.has(word)))]
}

function add(focus: Focus, topicId: string, amount: number): void {
  focus.weights[topicId] = (focus.weights[topicId] ?? 0) + amount
}

// A new request: older work fades, and the new words count most.
export function noteRequest(focus: Focus, text: string): void {
  for (const [topicId, weight] of Object.entries(focus.weights)) {
    const faded = weight * FADE
    if (faded < FORGET_BELOW) delete focus.weights[topicId]
    else focus.weights[topicId] = faded
  }
  focus.fromTools = {}
  focus.words = wordsOf(text)
  for (const topicId of topicsOf(text)) add(focus, topicId, FROM_REQUEST)
}

// The name of a file or the start of a command, never what a file holds.
export function toolText(call: Record<string, unknown>): string {
  return [call['file_path'], call['notebook_path'], call['command']]
    .filter((value): value is string => typeof value === 'string')
    .map(value => value.slice(0, 400))
    .join(' ')
}

export function noteTool(focus: Focus, text: string): void {
  for (const topicId of topicsOf(text)) {
    const already = focus.fromTools[topicId] ?? 0
    if (already >= MOST_FROM_TOOLS) continue
    focus.fromTools[topicId] = already + FROM_TOOL
    add(focus, topicId, FROM_TOOL)
  }
}

// How well a card fits the work: its topics' weight, plus a little for each of
// its own words that the developer just used. 0 when no topic matches.
export function fit(focus: Focus, card: { topics: readonly string[]; words: readonly string[] }): number {
  const weight = card.topics.reduce((sum, topicId) => sum + (focus.weights[topicId] ?? 0), 0)
  if (weight === 0) return 0
  const shared = card.words.filter(word => focus.words.includes(word)).length
  return weight / Math.sqrt(Math.max(1, card.topics.length)) + Math.min(shared, 3)
}

// A card fits when its topic came up in the request, or kept coming up in the work.
export const FITS = 2
