// The starter deck: works with no account. Each card is one idea that a
// developer meets again and again, short enough to read while waiting.

export type StarterCard = { id: string; topics: readonly string[]; front: string; back: string }

export const STARTER_DECK: readonly StarterCard[] = [
  // Git
  { id: 'git-rebase-merge', topics: ['git'], front: 'What does git rebase do to your commits that git merge doesn’t?', back: 'It writes new commits with new hashes on top of the target branch. Merge keeps the commits you have and adds a merge commit when the branches have diverged.' },
  { id: 'git-reflog', topics: ['git'], front: 'You ran git reset --hard and lost a commit. How do you find it again?', back: 'git reflog lists where HEAD has been. Check out or reset to the lost commit’s hash. Changes you never committed aren’t there.' },
  { id: 'git-revert-reset', topics: ['git'], front: 'To undo a commit that others have already pulled, revert or reset?', back: 'Revert. It adds a new commit that undoes the change, so nobody’s history is rewritten.' },
  { id: 'git-bisect', topics: ['git'], front: 'Which git command finds the commit that introduced a bug, and how?', back: 'git bisect. It runs a binary search between a good and a bad commit, so 1,000 commits take about 10 checks.' },

  // SQL and databases
  { id: 'sql-where-having', topics: ['sql'], front: 'WHERE or HAVING: which one filters groups?', back: 'HAVING. WHERE filters rows before GROUP BY runs, and HAVING filters the groups after it.' },
  { id: 'sql-null', topics: ['sql'], front: 'Why does WHERE x = NULL match no rows?', back: 'Comparing anything with NULL gives unknown, not true. Use IS NULL.' },
  { id: 'sql-not-in-null', topics: ['sql'], front: 'What happens to x NOT IN (subquery) when the subquery returns a NULL?', back: 'It is never true, so you get no rows. NOT EXISTS doesn’t have this problem.' },
  { id: 'index-leftmost', topics: ['indexes', 'sql'], front: 'You have a B-tree index on (a, b). Does a query that filters only on b use it well?', back: 'Usually not. The index is sorted by a first, so it helps most with filters on a, or on a and b together.' },
  { id: 'index-cost', topics: ['indexes', 'sql'], front: 'What does each extra database index cost you?', back: 'Slower writes, because inserts and many updates must change the index too, plus disk space and memory.' },
  { id: 'n-plus-one', topics: ['indexes', 'sql', 'ruby', 'python'], front: 'What is an N+1 query, and what fixes it?', back: 'One query loads a list, then one more runs for each row. Load the related rows together, with a join or a single IN query.' },
  { id: 'explain-analyze', topics: ['indexes', 'sql'], front: 'In PostgreSQL, what does EXPLAIN ANALYZE do that EXPLAIN doesn’t?', back: 'It runs the query and shows real times and row counts beside the estimates. Take care with writes, because they happen too.' },
  { id: 'acid', topics: ['transactions', 'sql'], front: 'What do the four letters in ACID stand for?', back: 'Atomicity, consistency, isolation and durability.' },
  { id: 'deadlock-order', topics: ['transactions', 'sql'], front: 'Two transactions deadlock because they update the same two rows. What simple rule prevents it?', back: 'Always lock rows in the same order, for example by id.' },
  { id: 'lost-update', topics: ['transactions'], front: 'Two requests read a counter, add one and save. One update is lost. Name two fixes.', back: 'Do it in one statement (SET n = n + 1), or lock the row first with SELECT … FOR UPDATE. A version check that retries also works.' },
  { id: 'idempotency-key', topics: ['transactions', 'http', 'queues'], front: 'What does an idempotency key let a client do safely?', back: 'Retry a request that may already have worked. The server stores the first result under the key and returns it again.' },
  { id: 'migration-column', topics: ['migrations', 'sql'], front: 'How do you rename a column with no downtime?', back: 'Add the new column, write to both, backfill, switch the reads, then drop the old one in a later release.' },
  { id: 'migration-index', topics: ['migrations', 'indexes'], front: 'In PostgreSQL, how do you add an index without blocking writes to a busy table?', back: 'CREATE INDEX CONCURRENTLY. It takes longer and can’t run inside a transaction block.' },

  // Systems
  { id: 'cache-aside', topics: ['caching'], front: 'How does cache-aside work on a read?', back: 'Look in the cache first. On a miss, read the database, put the value in the cache and return it.' },
  { id: 'cache-stampede', topics: ['caching', 'distributed'], front: 'What is a cache stampede, and how do you soften one?', back: 'A popular key expires and many requests rebuild it at once. Let one request rebuild it while the others wait or get the old value, and add jitter to expiry times.' },
  { id: 'lru', topics: ['caching', 'algorithms'], front: 'Which two data structures give an LRU cache O(1) reads and writes?', back: 'A hash map to find an entry, and a doubly linked list to keep entries in order of use.' },
  { id: 'at-least-once', topics: ['queues', 'distributed'], front: 'A queue delivers “at least once”. What must your consumer handle?', back: 'The same message arriving twice. Make the work idempotent.' },
  { id: 'dead-letter', topics: ['queues'], front: 'What is a dead-letter queue for?', back: 'It holds messages that keep failing, so they stop blocking the rest and you can look at them later.' },
  { id: 'cap', topics: ['distributed'], front: 'In the CAP theorem, what do you choose between when the network splits?', back: 'Consistency or availability: refuse some requests, or answer with data that may be out of date.' },
  { id: 'quorum', topics: ['distributed'], front: 'With N replicas, what must be true of W and R so that a read overlaps the latest write?', back: 'W + R > N. For example, with N = 3, write to 2 and read from 2.' },
  { id: 'consistent-hashing', topics: ['distributed', 'caching'], front: 'Why use consistent hashing instead of hash(key) mod N?', back: 'When a server joins or leaves, only about 1/N of the keys move. With mod N, nearly all of them do.' },
  { id: 'backoff-jitter', topics: ['distributed', 'http', 'queues'], front: 'Why add jitter to exponential backoff?', back: 'Without it, clients that failed together retry together and hit the server in waves.' },
  { id: 'token-bucket', topics: ['distributed', 'http'], front: 'How does a token bucket rate limiter allow short bursts?', back: 'Tokens refill at a steady rate up to a maximum. Saved tokens can be spent at once, so the bucket’s size is the largest burst.' },
  { id: 'p99', topics: ['observability', 'distributed'], front: 'Why watch p99 latency and not only the average?', back: 'An average hides the slowest requests. One page often makes many calls, so many people meet the slow 1%.' },
  { id: 'metrics-logs-traces', topics: ['observability'], front: 'Metrics, logs and traces: what does each one tell you?', back: 'Metrics show that something is wrong, traces show where the time goes across services, and logs show what happened in one place.' },

  // HTTP and security
  { id: 'http-401-403', topics: ['http', 'security'], front: '401 or 403: which one means “I know who you are, and you can’t do this”?', back: '403 Forbidden. 401 means that you haven’t proved who you are.' },
  { id: 'http-put-patch', topics: ['http'], front: 'What is the difference between PUT and PATCH?', back: 'PUT replaces the whole resource and is idempotent. PATCH changes part of it and may not be.' },
  { id: 'http-502-504', topics: ['http', 'observability'], front: '502 or 504 from a proxy: what does each one say about the server behind it?', back: '502: it sent a bad answer. 504: it didn’t answer in time.' },
  { id: 'cors', topics: ['http', 'security', 'javascript'], front: 'Who enforces CORS: the server or the browser?', back: 'The browser. The server only sends headers that say which origins may read its answers, so CORS doesn’t protect an API from other clients.' },
  { id: 'csrf', topics: ['security', 'http'], front: 'Why does CSRF work, and what does a SameSite cookie change?', back: 'Browsers attach cookies to requests that other sites start. SameSite=Lax or Strict stops most of those requests from carrying the cookie.' },
  { id: 'password-hash', topics: ['security'], front: 'Why store passwords with bcrypt or Argon2 and not SHA-256?', back: 'They are slow on purpose and use a salt for each password, so guessing billions of passwords costs far more.' },
  { id: 'jwt-revoke', topics: ['security'], front: 'What is hard about signing someone out when sessions are JWTs?', back: 'A token stays valid until it expires, because nothing is looked up. Keep access tokens short-lived, or check a list of revoked ones.' },
  { id: 'sql-injection', topics: ['security', 'sql'], front: 'What stops SQL injection, and why?', back: 'Parameterized queries. The database gets the values apart from the SQL, so input is never read as code.' },

  // Web
  { id: 'react-effect-deps', topics: ['react'], front: 'What does an empty dependency array tell useEffect?', back: 'Run after the first render only. Strict Mode in development runs it twice to help you find missing cleanup.' },
  { id: 'react-key', topics: ['react'], front: 'Why is the array index a poor React key for a list that can be reordered?', back: 'React matches items by key, so state and inputs stay with the position and not with the item.' },
  { id: 'react-state-async', topics: ['react'], front: 'You call setCount(count + 1) twice in one handler. How much does count go up?', back: 'By 1, because both calls read the same count. Use setCount(c => c + 1).' },
  { id: 'ts-unknown-any', topics: ['typescript'], front: 'Why choose unknown over any?', back: 'unknown accepts any value too, but makes you check its type before you use it. any turns checking off.' },
  { id: 'ts-discriminated', topics: ['typescript'], front: 'What makes a TypeScript union “discriminated”?', back: 'Every member has the same field with a different literal value, such as kind, so checking that field narrows the type.' },
  { id: 'js-microtask', topics: ['javascript'], front: 'Which runs first: a resolved promise’s then, or setTimeout(…, 0)?', back: 'The then. Microtasks run as soon as the current code ends, before the next timer.' },
  { id: 'js-promise-all', topics: ['javascript', 'typescript'], front: 'What does Promise.all do when one promise rejects?', back: 'It rejects at once with that error. The others keep running. Promise.allSettled waits for every result.' },
  { id: 'css-specificity', topics: ['css'], front: 'Which wins: one id selector, or ten class selectors?', back: 'The id. Specificity compares ids first, then classes, then elements, and never carries over.' },
  { id: 'css-stacking', topics: ['css'], front: 'z-index: 9999 still sits under another element. What is the usual cause?', back: 'It is inside a stacking context that is itself lower. transform or an opacity below 1 on a parent creates one.' },

  // Languages
  { id: 'py-mutable-default', topics: ['python'], front: 'What goes wrong with def f(items=[]) in Python?', back: 'The list is made once, when the function is defined, so every call shares it. Use None and make the list inside.' },
  { id: 'py-gil', topics: ['python'], front: 'In standard CPython, do threads speed up CPU-heavy Python code?', back: 'No. The GIL lets one thread run Python code at a time. Use processes. Threads still help while waiting on I/O.' },
  { id: 'rb-includes', topics: ['ruby', 'sql'], front: 'In Rails, how do you avoid one query per post when a list shows each author?', back: 'Load the authors up front with Post.includes(:author).' },
  { id: 'rb-symbol-string', topics: ['ruby'], front: 'Why are Ruby symbols good hash keys?', back: 'The same symbol is always the same object, so comparing two is fast and they can’t be changed.' },
  { id: 'go-nil-map', topics: ['go'], front: 'In Go, what happens when you write to a nil map?', back: 'It panics. Reading one is fine and gives the zero value. Make it first with make.' },
  { id: 'go-channel-unbuffered', topics: ['go'], front: 'When does a send on an unbuffered Go channel return?', back: 'When another goroutine receives the value. With no receiver, the sender blocks forever.' },
  { id: 'rust-borrow', topics: ['rust'], front: 'What is Rust’s borrowing rule?', back: 'At any time you can have many shared references or one mutable reference, never both.' },
  { id: 'swift-weak', topics: ['swift'], front: 'Why write [weak self] in a stored Swift closure?', back: 'If the object keeps the closure and the closure keeps the object, neither is freed. A weak reference breaks the cycle.' },

  // Tools and practice
  { id: 'docker-layers', topics: ['docker'], front: 'Why copy package.json before the rest of the code in a Dockerfile?', back: 'Docker reuses layers until one changes. This way, editing code doesn’t install every dependency again.' },
  { id: 'docker-cmd-entrypoint', topics: ['docker'], front: 'In a Dockerfile, how do CMD and ENTRYPOINT work together?', back: 'ENTRYPOINT is the program that runs. CMD gives its default arguments, which docker run can replace.' },
  { id: 'k8s-probes', topics: ['kubernetes'], front: 'Liveness or readiness probe: which one restarts the container?', back: 'Liveness. A failed readiness probe only stops traffic from reaching the pod.' },
  { id: 'test-flaky', topics: ['testing'], front: 'Name three common causes of a flaky test.', back: 'Real time or timeouts, state shared between tests, and results that depend on order.' },
  { id: 'test-mock-boundary', topics: ['testing'], front: 'What is the risk of mocking too much?', back: 'The test checks your assumptions and not the real behavior, so it passes while the code is broken. Mock at the edges, like the network.' },
  { id: 'alg-binary-search', topics: ['algorithms'], front: 'What must be true of the data for binary search, and how long does it take?', back: 'It must be sorted. O(log n): a million items take about 20 steps.' },
  { id: 'alg-hash-map', topics: ['algorithms'], front: 'What are a hash map’s average and worst-case lookup times?', back: 'O(1) on average. O(n) at worst, when many keys land in the same bucket.' },
  { id: 'alg-dp', topics: ['algorithms'], front: 'What two signs suggest dynamic programming?', back: 'The same smaller problems come up again, and the best answer is built from best answers to them.' },
  { id: 'sh-set-e', topics: ['shell'], front: 'What does set -euo pipefail do at the top of a Bash script?', back: 'It stops on most errors, on unset variables, and when any command in a pipe fails.' },
  { id: 'sh-quotes', topics: ['shell'], front: 'Why write "$file" and not $file in Bash?', back: 'Without quotes, Bash splits the value at spaces and expands * in it, so one name can become several.' },
]
