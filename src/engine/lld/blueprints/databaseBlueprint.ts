import type { LLDBlueprint } from "../lldTypes";
import {
  LESSON_SCENARIOS,
  METRICS_SOURCE_NOTE,
  component,
  connection,
  dependency,
  quiz,
  stage,
  tierLabel,
} from "./blueprintHelpers";

const components = [
  component(
    {
      id: "connection-listener",
      name: "Connection Listener",
      shortLabel: "Listener",
      role: "listener",
      visualPrimitiveType: "DatabaseNode",
      responsibility:
        "Accepts client database connections, performs authentication and protocol negotiation, and admits sessions to the pool.",
      whyItExists:
        "Clients connect over a stateful protocol; a dedicated listener isolates handshake, authentication, and connection limits from query execution.",
      inputs: ["Client connection", "Database credentials"],
      outputs: ["Authenticated session", "Negotiated protocol parameters"],
      dependencies: ["Authentication store", "Protocol implementation"],
      processingBehavior:
        "Completes the handshake, verifies credentials against the role store, and passes the authenticated session to the connection pool.",
      failureConditions: [
        "Credential verification fails or the role is disabled",
        "Connection storm exceeds the listener backlog",
      ],
      relatedConcepts: ["Authentication", "Connection handshake", "Session limits"],
      stageIds: ["accept-connection"],
    },
    0
  ),
  component(
    {
      id: "connection-pool",
      name: "Connection Pool",
      shortLabel: "Pool",
      role: "pool",
      visualPrimitiveType: "DatabaseNode",
      responsibility:
        "Binds each authenticated session to a worker process or thread and bounds the number of concurrently executing queries.",
      whyItExists:
        "Database execution consumes memory and CPU per session; pooling converts unlimited client connections into a controlled worker budget.",
      inputs: ["Authenticated session", "Worker capacity configuration"],
      outputs: ["Session-to-worker binding", "Admission or queue decision"],
      dependencies: ["Worker process manager", "Max-connections setting"],
      processingBehavior:
        "Assigns an idle worker when capacity exists, queues the session otherwise, and returns the worker to the pool when the session ends.",
      failureConditions: [
        "All workers busy, causing query queueing and timeout",
        "Idle-session leak exhausts the pool",
      ],
      relatedConcepts: ["Worker processes", "Admission control", "Session pooling"],
      stageIds: ["accept-connection"],
    },
    1
  ),
  component(
    {
      id: "query-parser",
      name: "Query Parser",
      shortLabel: "Parser",
      role: "parser",
      visualPrimitiveType: "DatabaseNode",
      responsibility:
        "Lexes and parses SQL text into a syntax tree and validates it against the catalog of tables, columns, and types.",
      whyItExists:
        "Every later stage needs a structured, semantically checked representation; parsing is where syntax and name-resolution errors are caught.",
      inputs: ["SQL statement text", "Catalog metadata"],
      outputs: ["Parsed syntax tree", "Parse or binding error"],
      dependencies: ["SQL grammar", "System catalog"],
      processingBehavior:
        "Tokenizes the statement, builds the syntax tree, resolves object names against the catalog, and rejects invalid or ambiguous references.",
      failureConditions: [
        "Syntax error or unsupported SQL construct",
        "Table or column does not exist in the catalog",
      ],
      relatedConcepts: ["SQL grammar", "Name resolution", "Syntax tree"],
      stageIds: ["parse-query", "query-failure"],
    },
    2
  ),
  component(
    {
      id: "query-planner",
      name: "Query Planner",
      shortLabel: "Planner",
      role: "planner",
      visualPrimitiveType: "DatabaseNode",
      responsibility:
        "Transforms the parsed statement into an executable plan tree of scans, joins, filters, and aggregations.",
      whyItExists:
        "The same logical query has many physical strategies; the planner is where a correct but naive plan becomes an efficient one.",
      inputs: ["Parsed syntax tree", "Table statistics"],
      outputs: ["Logical and physical plan", "Estimated cost"],
      dependencies: ["Catalog statistics", "Access-path rules"],
      processingBehavior:
        "Enumerates access paths, chooses join order and algorithms, and emits a plan tree with estimated row counts and costs.",
      failureConditions: [
        "Stale statistics lead to a poor join order",
        "Plan search space is truncated for a complex query",
      ],
      relatedConcepts: ["Plan tree", "Join order", "Cost estimation"],
      stageIds: ["plan-query"],
    },
    3
  ),
  component(
    {
      id: "optimizer",
      name: "Optimizer",
      shortLabel: "Optimizer",
      role: "optimizer",
      visualPrimitiveType: "DatabaseNode",
      responsibility:
        "Applies cost-based and rule-based rewrites to pick the lowest-cost physical plan from the planner's alternatives.",
      whyItExists:
        "Planning generates candidates; a cost model must compare them using statistics, indexes, and expected I/O rather than guesswork.",
      inputs: ["Candidate plans", "Cost model and statistics"],
      outputs: ["Chosen physical plan"],
      dependencies: ["Cost model", "Index and table statistics"],
      processingBehavior:
        "Scores candidates by estimated I/O and CPU, applies predicate pushdown and join reordering, and selects the cheapest plan.",
      failureConditions: [
        "Selectivity estimates are badly wrong",
        "Optimizer timeout falls back to a default plan",
      ],
      relatedConcepts: ["Cost-based optimization", "Predicate pushdown", "Selectivity"],
      stageIds: ["optimize-plan"],
    },
    4
  ),
  component(
    {
      id: "execution-engine",
      name: "Execution Engine",
      shortLabel: "Executor",
      role: "engine",
      visualPrimitiveType: "DatabaseNode",
      responsibility:
        "Runs the chosen plan by driving scans, joins, filters, and aggregations over pages and returning result rows.",
      whyItExists:
        "Planning is declarative; the execution engine is the imperative iterator machinery that actually produces rows within a transaction.",
      inputs: ["Chosen physical plan", "Transaction context"],
      outputs: ["Result rows", "Execution statistics", "Runtime error"],
      dependencies: ["Index manager", "Buffer cache", "Transaction manager"],
      processingBehavior:
        "Interprets plan operators, requests pages through the buffer and index managers, and streams or materializes result rows.",
      failureConditions: [
        "Deadlock or lock timeout during execution",
        "Operators spill beyond configured memory limits",
      ],
      relatedConcepts: ["Volcano iterator", "Plan operators", "Result streaming"],
      stageIds: ["execute-plan", "index-lookup", "buffer-hit", "transaction-commit", "query-failure"],
    },
    5
  ),
  component(
    {
      id: "buffer-cache-manager",
      name: "Buffer Cache Manager",
      shortLabel: "Buffer",
      role: "cache",
      visualPrimitiveType: "DatabaseNode",
      responsibility:
        "Keeps hot data pages in memory, serves them without disk I/O on a hit, and evicts pages under memory pressure.",
      whyItExists:
        "Disk reads dominate database latency; the buffer pool is the primary mechanism that amortizes repeated page access.",
      inputs: ["Page request", "Replacement policy state"],
      outputs: ["Cached page or miss", "Dirty-page set"],
      dependencies: ["Shared memory budget", "Storage engine"],
      processingBehavior:
        "Checks the page table, returns a pinned page on a hit, or requests the page from storage on a miss and inserts it into the pool.",
      failureConditions: [
        "Working set exceeds the buffer pool, causing thrashing",
        "Dirty pages cannot be flushed fast enough during checkpoint",
      ],
      relatedConcepts: ["Buffer pool", "Page replacement", "Checkpoint"],
      stageIds: ["buffer-hit", "storage-read"],
    },
    6
  ),
  component(
    {
      id: "index-manager",
      name: "Index Manager",
      shortLabel: "Index",
      role: "registry",
      visualPrimitiveType: "DatabaseNode",
      responsibility:
        "Maintains B-tree or hash index structures and uses them to locate matching rows without scanning whole tables.",
      whyItExists:
        "Indexes turn selective predicates into bounded page lookups, which is often the difference between milliseconds and a full scan.",
      inputs: ["Index lookup key or range", "Index metadata"],
      outputs: ["Matching row identifiers", "Index page requests"],
      dependencies: ["Buffer cache", "Index definitions"],
      processingBehavior:
        "Traverses the index structure, collects matching row identifiers, and requests the corresponding table pages.",
      failureConditions: [
        "Index corruption forces a rebuild",
        "Low-selectivity predicate makes the index slower than a scan",
      ],
      relatedConcepts: ["B-tree", "Selectivity", "Covering index"],
      stageIds: ["index-lookup", "buffer-hit"],
    },
    7
  ),
  component(
    {
      id: "storage-engine",
      name: "Storage Engine",
      shortLabel: "Storage",
      role: "engine",
      visualPrimitiveType: "DatabaseNode",
      responsibility:
        "Reads and writes data pages on durable storage, manages extents, and performs checkpoints of dirty buffers.",
      whyItExists:
        "Memory is volatile and bounded; the storage engine is the durable substrate beneath the buffer pool and WAL.",
      inputs: ["Page read or write request", "Checkpoint target"],
      outputs: ["Persisted page", "Loaded data page"],
      dependencies: ["File system or block device", "Page format and checksums"],
      processingBehavior:
        "Reads pages into the buffer pool, writes dirty pages during checkpoints, and verifies checksums on read.",
      failureConditions: [
        "Disk full or I/O error during write",
        "Corrupted page detected by checksum",
      ],
      relatedConcepts: ["Data page", "Extent", "Checkpoint"],
      stageIds: ["storage-read", "wal-flush"],
    },
    8
  ),
  component(
    {
      id: "transaction-manager",
      name: "Transaction Manager",
      shortLabel: "Txn",
      role: "engine",
      visualPrimitiveType: "DatabaseNode",
      responsibility:
        "Assigns transaction identifiers, tracks isolation and locks, and drives commit or rollback after execution.",
      whyItExists:
        "Multiple statements must behave atomically and respect isolation; the transaction manager is the arbiter of visibility and durability order.",
      inputs: ["Transaction begin, commit, or rollback", "Lock requests"],
      outputs: ["Transaction state", "Commit or abort decision"],
      dependencies: ["Lock manager", "Write-ahead log"],
      processingBehavior:
        "Opens a transaction, coordinates locking and visibility, writes a commit record through the WAL, then releases locks and publishes the outcome.",
      failureConditions: [
        "Deadlock detection aborts a victim transaction",
        "Long-running transaction retains locks and blocks others",
      ],
      relatedConcepts: ["ACID", "Isolation level", "Two-phase locking"],
      stageIds: ["transaction-commit", "query-failure"],
    },
    9
  ),
  component(
    {
      id: "write-ahead-log",
      name: "Write-Ahead Log",
      shortLabel: "WAL",
      role: "wal",
      visualPrimitiveType: "DatabaseNode",
      responsibility:
        "Records redo and undo information durably before data pages are written, enabling crash recovery.",
      whyItExists:
        "Without a WAL, a crash between memory updates and page flushes would lose committed work or corrupt on-disk state.",
      inputs: ["Transaction mutation records", "Flush and checkpoint requests"],
      outputs: ["Durable log records", "Recovery replay stream", "Replication stream"],
      dependencies: ["Durable log storage", "Log sequence numbers"],
      processingBehavior:
        "Appends log records in order, flushes according to the durability policy, and exposes records for recovery and replication.",
      failureConditions: [
        "Log device fills or fsync fails",
        "Log truncation removes records needed by a lagging replica",
      ],
      relatedConcepts: ["Redo log", "Log sequence number", "Crash recovery"],
      stageIds: ["transaction-commit", "wal-flush", "replicate"],
    },
    10
  ),
  component(
    {
      id: "replication-handler",
      name: "Replication Handler",
      shortLabel: "Replication",
      role: "replication",
      classification: "tech-specific-example",
      optional: true,
      configuredNote:
        "Streaming, logical, or statement-based replication is a technology-specific configuration; this is not a universal database requirement.",
      responsibility:
        "Ships WAL records or logical changes to replicas and tracks their acknowledged positions.",
      whyItExists:
        "Replication provides read scaling and failover, but only if the primary tracks how far each replica has consumed the log.",
      inputs: ["WAL or logical change stream", "Replica acknowledgement"],
      outputs: ["Replica progress", "Failover candidate state"],
      dependencies: ["Network link to replicas", "Replication slot or position"],
      processingBehavior:
        "Streams log records to each replica, records acknowledged positions, and reports lag for failover decisions.",
      failureConditions: [
        "Replica lag exceeds the acceptable read-freshness bound",
        "Network partition causes unbounded WAL retention",
      ],
      relatedConcepts: ["Streaming replication", "Replica lag", "Failover"],
      stageIds: ["replicate"],
    },
    11
  ),
];

const connections = [
  connection(
    "db-conn-listener-pool",
    "connection-listener",
    "connection-pool",
    "data-flow",
    "Authenticated session",
    "The listener hands an authenticated session to the worker pool."
  ),
  connection(
    "db-conn-pool-parser",
    "connection-pool",
    "query-parser",
    "data-flow",
    "SQL statement",
    "An admitted session submits SQL text into parsing."
  ),
  connection(
    "db-conn-parser-planner",
    "query-parser",
    "query-planner",
    "data-flow",
    "Parsed tree",
    "The syntax tree becomes the planner's logical input."
  ),
  connection(
    "db-conn-planner-optimizer",
    "query-planner",
    "optimizer",
    "data-flow",
    "Candidate plans",
    "The planner proposes access paths for cost comparison."
  ),
  connection(
    "db-conn-optimizer-exec",
    "optimizer",
    "execution-engine",
    "control-flow",
    "Chosen plan",
    "The cheapest physical plan is sent to execution."
  ),
  connection(
    "db-conn-exec-index",
    "execution-engine",
    "index-manager",
    "control-flow",
    "Index access request",
    "Execution asks the index manager to locate rows for a predicate."
  ),
  connection(
    "db-conn-index-buffer",
    "index-manager",
    "buffer-cache-manager",
    "data-flow",
    "Index page request",
    "Index traversal requests pages through the buffer cache."
  ),
  connection(
    "db-conn-buffer-storage",
    "buffer-cache-manager",
    "storage-engine",
    "data-flow",
    "Page miss",
    "A buffer miss asks durable storage to load the page."
  ),
  connection(
    "db-conn-storage-buffer",
    "storage-engine",
    "buffer-cache-manager",
    "return-flow",
    "Loaded page",
    "The storage engine returns the page for insertion into the buffer pool."
  ),
  connection(
    "db-conn-buffer-exec",
    "buffer-cache-manager",
    "execution-engine",
    "return-flow",
    "Rows or page",
    "A buffer hit returns data directly to the execution operator."
  ),
  connection(
    "db-conn-exec-txn",
    "execution-engine",
    "transaction-manager",
    "control-flow",
    "Transaction boundary",
    "Execution reports commit or rollback intent to the transaction manager."
  ),
  connection(
    "db-conn-txn-wal",
    "transaction-manager",
    "write-ahead-log",
    "data-flow",
    "Mutation record",
    "Commit writes redo and undo records through the WAL."
  ),
  connection(
    "db-conn-wal-storage",
    "write-ahead-log",
    "storage-engine",
    "data-flow",
    "Flush request",
    "WAL records are flushed to durable log storage before page writes."
  ),
  connection(
    "db-conn-wal-repl",
    "write-ahead-log",
    "replication-handler",
    "event-flow",
    "Replication stream",
    "Committed log records are streamed to configured replicas.",
    { optional: true }
  ),
  connection(
    "db-conn-parser-txn",
    "query-parser",
    "transaction-manager",
    "failure-flow",
    "Statement failure",
    "Parse or binding errors abort the current transaction context.",
    { sourcePortId: "sig", targetPortId: "sig" }
  ),
  connection(
    "db-conn-exec-txn-failure",
    "execution-engine",
    "transaction-manager",
    "failure-flow",
    "Execution failure",
    "Runtime errors request rollback before locks are released.",
    { sourcePortId: "sig", targetPortId: "sig" }
  ),
];

const stages = [
  stage(
    "accept-connection",
    1,
    "Accept Connection",
    "mandatory",
    ["connection-listener", "connection-pool"],
    ["db-conn-listener-pool"],
    "The listener authenticates the client and the pool binds it to a bounded worker.",
    ["DATABASE_QUERY_STARTED"],
    [0.85, 1]
  ),
  stage(
    "parse-query",
    2,
    "Parse Query",
    "mandatory",
    ["query-parser"],
    ["db-conn-pool-parser"],
    "SQL is parsed into a syntax tree and object names are resolved against the catalog.",
    ["DATABASE_QUERY_STARTED"],
    [0.2, 0.4]
  ),
  stage(
    "plan-query",
    3,
    "Plan Query",
    "mandatory",
    ["query-planner"],
    ["db-conn-parser-planner"],
    "The planner enumerates scans, joins, and access paths with estimated costs.",
    ["DATABASE_QUERY_STARTED"],
    [0.3, 0.5]
  ),
  stage(
    "optimize-plan",
    4,
    "Optimize Plan",
    "mandatory",
    ["optimizer"],
    ["db-conn-planner-optimizer"],
    "The cost model chooses the cheapest physical plan from the candidates.",
    ["DATABASE_QUERY_STARTED"],
    [0.35, 0.55]
  ),
  stage(
    "execute-plan",
    5,
    "Execute Plan",
    "mandatory",
    ["execution-engine"],
    ["db-conn-optimizer-exec"],
    "The execution engine drives plan operators and requests index or table pages.",
    ["DATABASE_QUERY_STARTED"],
    [0.5, 0.8]
  ),
  stage(
    "index-lookup",
    6,
    "Locate Rows via Index",
    "mandatory",
    ["execution-engine", "index-manager"],
    ["db-conn-exec-index"],
    "The index manager traverses an index to find row identifiers for the predicate.",
    ["DATABASE_QUERY_STARTED"],
    [0.4, 0.65]
  ),
  stage(
    "buffer-hit",
    7,
    "Serve Page from Buffer",
    "branch-hit",
    ["index-manager", "buffer-cache-manager", "execution-engine"],
    ["db-conn-index-buffer", "db-conn-buffer-exec"],
    "A page already in memory is returned without disk I/O.",
    ["DATABASE_QUERY_STARTED"],
    [0.1, 0.3]
  ),
  stage(
    "storage-read",
    8,
    "Read Page from Storage",
    "branch-miss",
    ["buffer-cache-manager", "storage-engine"],
    ["db-conn-buffer-storage", "db-conn-storage-buffer"],
    "A buffer miss loads the page from durable storage and inserts it into the pool.",
    ["DATABASE_QUERY_COMPLETED"],
    [0.05, 0.2]
  ),
  stage(
    "transaction-commit",
    9,
    "Commit Transaction",
    "mandatory",
    ["execution-engine", "transaction-manager", "write-ahead-log"],
    ["db-conn-exec-txn", "db-conn-txn-wal"],
    "The transaction manager writes a commit record through the WAL before acknowledging.",
    ["DATABASE_QUERY_COMPLETED"],
    [0.5, 0.8]
  ),
  stage(
    "wal-flush",
    10,
    "Flush WAL and Pages",
    "async-background",
    ["write-ahead-log", "storage-engine"],
    ["db-conn-wal-storage"],
    "Durable log records are flushed, and dirty pages are written later at checkpoint.",
    ["PROCESSING_COMPLETED"],
    [0.02, 0.15]
  ),
  stage(
    "replicate",
    11,
    "Stream to Replicas",
    "async-background",
    ["write-ahead-log", "replication-handler"],
    ["db-conn-wal-repl"],
    "When replication is configured, committed log records stream to replicas.",
    ["PROCESSING_COMPLETED"],
    [0.01, 0.1]
  ),
  stage(
    "query-failure",
    12,
    "Abort and Roll Back",
    "failure-path",
    ["query-parser", "execution-engine", "transaction-manager"],
    ["db-conn-parser-txn", "db-conn-exec-txn-failure"],
    "Parse or execution errors trigger rollback so partial work does not become visible.",
    ["REQUEST_DROPPED", "NODE_FAILURE"],
    [0, 0.12]
  ),
];

const dependencies = [
  dependency(
    "db-dep-parser-catalog",
    "query-parser",
    "query-planner",
    "data",
    "The parsed tree and catalog metadata feed plan enumeration."
  ),
  dependency(
    "db-dep-planner-stats",
    "query-planner",
    "optimizer",
    "data",
    "Cost comparison consumes planner estimates and catalog statistics."
  ),
  dependency(
    "db-dep-exec-buffer",
    "execution-engine",
    "buffer-cache-manager",
    "interface",
    "Execution reads and writes pages only through the buffer manager contract."
  ),
  dependency(
    "db-dep-index-buffer",
    "index-manager",
    "buffer-cache-manager",
    "runtime",
    "Index traversal needs buffer-managed pages to avoid direct disk access."
  ),
  dependency(
    "db-dep-txn-wal",
    "transaction-manager",
    "write-ahead-log",
    "runtime",
    "Commit durability depends on writing and flushing a WAL commit record."
  ),
  dependency(
    "db-dep-repl-wal",
    "replication-handler",
    "write-ahead-log",
    "interface",
    "Replication ships log records using the WAL's ordered stream contract."
  ),
];

export const databaseBlueprint = {
  id: "lld-database",
  parentHldComponentIds: ["database-node"],
  parentComponentTypeHint: "DatabaseNode",
  hierarchyLevel: 1,
  title: "Relational Database Internals",
  subtitle: "Parse, plan, optimize, execute, buffer, index, WAL, and replicate",
  description:
    "A conceptual relational engine: connections are pooled, SQL is parsed, planned, and cost-optimized, the executor reads through indexes and the buffer pool, and transactions commit through a write-ahead log before asynchronous flushing and replication.",
  responsibility:
    "Execute relational queries correctly and durably while separating parsing, planning, physical execution, memory buffering, transactions, and crash-safe logging.",
  conceptualDistinctionNote:
    "This is a conceptual relational engine, not one vendor's exact implementation. Real databases differ in optimizer design, concurrency control, storage format, and whether replication is synchronous or asynchronous.",
  learningObjectives: [
    "Trace a query from connection admission through parsing, planning, execution, and commit.",
    "Explain why the query planner and optimizer are distinct concerns.",
    "Describe how the buffer cache and index manager reduce storage I/O.",
    "Explain why the write-ahead log is written before data pages are flushed.",
  ],
  visualLayout: {
    sheetSize: 38,
    tierLabels: [
      tierLabel("Connection & Parse", [-5.1, 0.2, -6.4]),
      tierLabel("Plan & Execute", [-5.1, 0.2, -2.6]),
      tierLabel("Storage & Durability", [-5.1, 0.2, 1.2]),
    ],
  },
  internalComponents: components,
  internalConnections: connections,
  interfaces: [
    {
      id: "db-iface-wire",
      name: "Client Wire Protocol",
      kind: "inbound",
      methods: ["connect", "prepare", "execute", "commit"],
      contractSummary:
        "Stateful client protocol for authentication, statement execution, transactions, and result streaming.",
    },
    {
      id: "db-iface-catalog",
      name: "System Catalog",
      kind: "internal-spi",
      methods: ["resolveTable", "describeColumn", "readStatistics"],
      contractSummary:
        "Internal metadata contract used by the parser, planner, and optimizer.",
    },
    {
      id: "db-iface-replication",
      name: "Replication Stream",
      kind: "outbound",
      methods: ["streamWal", "acknowledgePosition", "reportLag"],
      contractSummary:
        "Optional technology-specific stream that ships WAL or logical changes to replicas.",
    },
  ],
  processingStages: stages,
  dependencies,
  simulationMapping: {
    hldNodeIds: ["database-node"],
    supportedScenarios: LESSON_SCENARIOS,
    metricsSourceNote: METRICS_SOURCE_NOTE,
    eventToStageRules: [
      {
        eventType: "DATABASE_QUERY_STARTED",
        stageId: "parse-query",
        note: "A real query-start event activates parsing, planning, and execution stages in order.",
      },
      {
        eventType: "DATABASE_QUERY_COMPLETED",
        stageId: "transaction-commit",
        note: "Query completion projects onto commit and durable log ordering.",
      },
      {
        eventType: "PROCESSING_COMPLETED",
        stageId: "wal-flush",
        note: "Completed processing projects onto WAL flush and checkpoint activity.",
      },
      {
        eventType: "NODE_FAILURE",
        stageId: "query-failure",
        note: "A database node failure activates abort and rollback behavior.",
      },
      {
        eventType: "REQUEST_DROPPED",
        stageId: "query-failure",
        note: "A dropped request projects onto the query failure path.",
      },
    ],
  },
  knowledgeChecks: [
    quiz("db-quiz-planner", {
      question: "What is the query planner's purpose?",
      correctLabel:
        "To turn a parsed statement into candidate plan trees of scans, joins, filters, and aggregations.",
      distractors: [
        "To store the final rows on disk and flush the write-ahead log.",
        "To authenticate the client and assign a worker process.",
      ],
      feedbackCorrect:
        "Correct. The planner builds logical and physical alternatives for the optimizer to score.",
      feedbackWrong:
        "Storage flushing and authentication belong to other components; the planner builds execution alternatives.",
      explanation:
        "The planner enumerates access paths and join strategies, and the optimizer then chooses the cheapest physical plan using statistics and a cost model.",
    }),
    quiz("db-quiz-wal", {
      question: "Why is the write-ahead log written before data pages are flushed?",
      correctLabel:
        "So committed changes can be replayed after a crash even if the data pages were not yet persisted.",
      distractors: [
        "So the optimizer can read the log instead of table statistics.",
        "So client connections can bypass authentication after a restart.",
      ],
      feedbackCorrect:
        "Correct. WAL-first ordering is the basis of crash recovery and durability.",
      feedbackWrong:
        "The WAL is a recovery and replication mechanism, not an optimizer input or authentication shortcut.",
      explanation:
        "If a crash occurs after commit but before dirty pages reach disk, recovery replays the log to reconstruct the committed state.",
    }),
    quiz("db-quiz-buffer", {
      question: "What does a buffer-cache hit avoid?",
      correctLabel:
        "A physical storage read, because the requested page is already in memory.",
      distractors: [
        "The need to parse the SQL statement.",
        "The need to assign a transaction identifier.",
      ],
      feedbackCorrect:
        "Correct. The buffer pool serves hot pages without disk I/O.",
      feedbackWrong:
        "Parsing and transaction identity still happen; the buffer cache specifically avoids storage reads.",
      explanation:
        "Pages loaded into the buffer pool remain cached until eviction, so repeated access to the same page avoids durable-storage latency.",
    }),
  ],
} satisfies LLDBlueprint;
