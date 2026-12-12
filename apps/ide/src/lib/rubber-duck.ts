import { CATS, type CatId } from "./cats";
import { BO_RUN_SUCCESS_LINES } from "./panda";

export type DuckBuddyId = CatId | "quackers";

export const DUCK_BUDDY_IDS: readonly DuckBuddyId[] = ["luna", "whiskers", "socks", "quackers"] as const;

export interface DuckBuddyProfile {
  id: DuckBuddyId;
  name: string;
  role: string;
  accent: string;
  greeting: string;
  squeakLine: string;
  celebration: string;
}

export const DUCK_BUDDIES: Record<DuckBuddyId, DuckBuddyProfile> = {
  luna: {
    id: "luna",
    name: CATS.luna.name,
    role: "Hype Debug Coach + 🦆",
    accent: CATS.luna.accent,
    greeting:
      "Luna & her tiny ducky are all ears! Tell me what your code is supposed to do — explaining it line by line usually makes the bug jump right out!",
    squeakLine: "*squeak!* Luna's ducky says you've totally got this!",
    celebration: "WOOHOO!! Luna does a victory backflip and squeaks the ducky! Go get that AC!",
  },
  whiskers: {
    id: "whiskers",
    name: CATS.whiskers.name,
    role: "Algorithm Detective + 🦆",
    accent: CATS.whiskers.accent,
    greeting:
      "Whiskers adjusts his glasses and taps the tiny ducky. Walk me through your invariants, loop bounds, and complexity — let's corner this bug.",
    squeakLine: "*squeak!* Whiskers notes that sound as Exhibit A.",
    celebration: "Case closed! Whiskers stamps 'SOLVED' on the case file. Clean debugging!",
  },
  socks: {
    id: "socks",
    name: CATS.socks.name,
    role: "Edge-Case Hunter + 🦆",
    accent: CATS.socks.accent,
    greeting:
      "Socks settles in with his white paws and a yellow ducky. No rush — tell me what's going wrong and we'll poke the sneaky edge cases together.",
    squeakLine: "*squeak…* Socks gently bats the ducky across your desk.",
    celebration: "Mrrrow! Socks gives you two crisp white paws up. Bug squashed!",
  },
  quackers: {
    id: "quackers",
    name: "Quackers",
    role: "Classic Rubber Duck",
    accent: "#d98c00",
    greeting:
      "Quack! Classic rubber-duck mode engaged. Explain your code to me like I'm a bright yellow plastic duck (because I am).",
    squeakLine: "*QUACK! SQUEAK!* (Translation: check line 1 again.)",
    celebration: "QUACK QUACK!! Another bug defeated by the ancient art of rubber-duck debugging!",
  },
};

export const DUCK_QUICK_PROMPTS: readonly { label: string; text: string }[] = [
  { label: "Wrong Answer", text: "I'm getting Wrong Answer — my output doesn't match the expected answer." },
  { label: "TLE / Too slow", text: "My solution is getting Time Limit Exceeded (TLE) on large inputs." },
  { label: "Crash / Segfault", text: "My code crashes or gets a Runtime Error / out-of-bounds access." },
  { label: "Compile error", text: "My code won't compile and I'm stuck on the compiler error." },
  { label: "Walk through logic", text: "Let me walk through what my code is supposed to do step by step." },
];

interface KeywordRule {
  pattern: RegExp;
  replies: Record<DuckBuddyId, string>;
}

const KEYWORD_RULES: readonly KeywordRule[] = [
  {
    pattern: /\b(tle|time\s*limit|slow|timeout|infinite|for\s*loop|while\s*loop|nested\s*loop|loops?)\b/i,
    replies: {
      luna: "Ooh, speed check! What's your time complexity in terms of N? Any nested loop hiding inside, or a while-loop whose stop condition never triggers?",
      whiskers:
        "Let's count operations: for N = 2×10⁵, O(N²) won't pass. Check nested loops, unnecessary copies inside loops, and fast I/O (ios::sync_with_stdio(false); cin.tie(nullptr);).",
      socks:
        "Hmm… could a while-loop be stuck forever when a pointer doesn't advance, or are you clearing a giant O(N) array inside every test case?",
      quackers:
        "*quack!* Trace how many times your innermost line runs when N is max. Does your loop variable always move closer to the exit?",
    },
  },
  {
    pattern: /\b(overflow|int|long|mod|modulo|negative|1e9|10\^9|ll)\b/i,
    replies: {
      luna: "Aha! Overflow alert! Are any intermediate products using 32-bit int before casting to long long? Try 1LL * a * b!",
      whiskers:
        "Check every multiplication, prefix sum, and modulo: in C++, (-a) % M is negative — use ((x % M) + M) % M, and watch 32-bit int sums.",
      socks:
        "Socks suspects a sneaky 32-bit int hiding in a helper variable or loop counter. What's the largest possible intermediate value?",
      quackers:
        "*squeak!* Plug max constraints into your biggest multiplication. Does it fit in 2×10⁹, or do you need 64-bit long long?",
    },
  },
  {
    pattern: /\b(rte|runtime|segfault|crash|index|bounds|out of|vector|array|null|pointer|stack)\b/i,
    replies: {
      luna: "Crash patrol! Check if you're accessing a[i+1] or a[i-1] at the ends of the array, or calling .back() / .top() on an empty container!",
      whiskers:
        "Check 0-based vs 1-based indexing, array size vs max N, division by zero, and whether recursion depth could blow the stack.",
      socks:
        "Socks peeks at your indices: what happens on i = 0, i = n - 1, or when the vector/queue is completely empty?",
      quackers:
        "*quack!* Point to every [index] in your code. Can any of them ever be -1 or >= size?",
    },
  },
  {
    pattern: /\b(dp|memo|recursion|recursive|state|transition|base\s*case)\b/i,
    replies: {
      luna: "DP time! Say your state meaning out loud: what does dp[i] represent, and is your base case initialized before the transition?",
      whiskers:
        "Verify three things: (1) memo sentinel isn't a valid answer (use -1 if 0 is valid), (2) base case comes before bounds/memo lookup, (3) state is reset per test case.",
      socks:
        "Wait — what's dp[0] (or the smallest subproblem)? Could two transitions accidentally overwrite each other in-place?",
      quackers:
        "*squeak!* Write down dp[0], dp[1], dp[2] by hand on a tiny example. Does your recurrence produce those exact numbers?",
    },
  },
  {
    pattern: /\b(graph|bfs|dfs|tree|visited|queue|edge|cycle|dijkstra|shortest)\b/i,
    replies: {
      luna: "Graph quest! Did you mark nodes as visited when pushing to the queue (not when popping), and handle disconnected components?",
      whiskers:
        "Check: undirected vs directed edges, 1-indexed node IDs, self-loops/parallel edges, and whether dist[] starts at INF (large enough for long long!).",
      socks:
        "Socks asks: what if the graph has 1 node and 0 edges, or isn't connected? Did you clear adj[] between test cases?",
      quackers:
        "*quack!* Draw a 3-node graph on paper and walk your BFS/DFS through it. Does every node get visited at most once?",
    },
  },
  {
    pattern: /\b(binary\s*search|mid|sort|comparator|lower_bound|upper_bound)\b/i,
    replies: {
      luna: "Binary search alert! Is your search space definitely monotonic, and can lo + hi overflow? Try lo + (hi - lo) / 2!",
      whiskers:
        "Check the boundary invariant: when lo + 1 == hi, does mid = (lo + hi) / 2 shrink the interval on BOTH branches, or could it loop forever?",
      socks:
        "What if the answer is at the very start (lo) or never exists at all? Also check if your sort comparator returns false for equal elements!",
      quackers:
        "*squeak!* Test your binary search on an array of size 1 and size 2. Does it terminate and land on the right boundary?",
    },
  },
  {
    pattern: /\b(compile|syntax|semicolon|brace|bracket|type|undeclared|error)\b/i,
    replies: {
      luna: "Start at the VERY FIRST compiler error — the ones below it are usually dominoes! Check the line right *above* it for a missing ';' or '}'.",
      whiskers:
        "Read the first error's exact line and column: check spelling/casing of identifiers, missing #include headers, and mismatched parameter types.",
      socks:
        "Socks gently points one line above the error: is there an unclosed quote, parenthesis, or stray brace hiding up there?",
      quackers:
        "*quack!* Ignore error #2 through #20 for now — explain just error #1 to me. What did the compiler expect there?",
    },
  },
  {
    pattern: /\b(wa|wrong\s*answer|output|sample|prints?|mismatch|test\s*case)\b/i,
    replies: {
      luna: "Let's hunt that WA! Trace your code on a tiny 3-element test case by hand — where does your variable first disagree with what you expected?",
      whiskers:
        "Classic WA checklist: (1) multi-test-case state not reset, (2) edge cases n = 0 / n = 1 / all equal, (3) output formatting / trailing spaces / Yes vs YES.",
      socks:
        "Socks loves edge cases: what happens if all numbers are equal, already sorted, reversed, or negative? Try printing intermediate values on a tiny input!",
      quackers:
        "*quack!* Pick the smallest input where your code fails. Walk me through line by line: what value does each variable hold?",
    },
  },
];

const GENERAL_SOCRATIC_PROMPTS: Record<DuckBuddyId, readonly string[]> = {
  luna: [
    "Okay, I'm following! Now trace the VERY FIRST iteration of your main loop — what are the exact values of your variables?",
    "Ooh interesting! What if the input is super tiny — like n = 1 or all zeros? Does your code still do the right thing?",
    "Wait a second — what assumption are you making right before that step? Is it *always* true?",
    "If you had to print ONE variable right in the middle to prove your logic is right, which variable would it be?",
    "And if there are multiple test cases, are all arrays/counters cleanly reset before the next one?",
  ],
  whiskers: [
    "Good start. What invariant is supposed to hold at the start of each step, and could any branch break it?",
    "Let's test the boundaries: what happens at the minimum constraint, maximum constraint, and when duplicates appear?",
    "Walk through the exact line where you update your answer — could it update too early, too late, or skip the last element?",
    "Compare what you *think* that condition checks vs what the operator actually evaluates (e.g., < vs <=, && vs ||).",
    "Are you mutating any input data in-place that a later step still expects to be unchanged?",
  ],
  socks: [
    "Mrrrow, keep going… what happens right after that line executes?",
    "Socks tilts his head: what if the input is empty, already sorted, or has negative numbers?",
    "Slow down on that `if` branch — is there a case that falls into the `else` when you didn't expect it to?",
    "Try explaining the next 3 lines like you're teaching a kitten. Which line feels the most suspicious?",
    "Could a variable from an earlier iteration or test case still be holding a stale value?",
  ],
  quackers: [
    "*quack!* Keep going — what does the next line do with that value?",
    "*squeak!* Wait: what if the input has only 1 element, or all elements are identical?",
    "*quack?* Read your condition out loud word for word. Does it match what you actually meant?",
    "*squeak!* Trace your variables on paper for 2 steps. Where is the first place reality differs from your plan?",
    "*quack!* Check initialization and cleanup — is anything uninitialized or left over from the previous test case?",
  ],
};

/**
 * Generates a local, zero-cost Socratic rubber-duck debugging reply tailored
 * to the chosen buddy and any bug keywords mentioned by the student.
 */
export function replyToDuckMessage(
  buddy: DuckBuddyId,
  userText: string,
  turnIndex: number,
  lastReply?: string,
): string {
  const trimmed = userText.trim();
  if (!trimmed) {
    return DUCK_BUDDIES[buddy].greeting;
  }

  for (const rule of KEYWORD_RULES) {
    if (rule.pattern.test(trimmed)) {
      const candidate = rule.replies[buddy];
      if (candidate !== lastReply) return candidate;
    }
  }

  const prompts = GENERAL_SOCRATIC_PROMPTS[buddy];
  const idx = Math.abs(turnIndex) % prompts.length;
  const pick = prompts[idx];
  if (pick === lastReply && prompts.length > 1) {
    return prompts[(idx + 1) % prompts.length];
  }
  return pick;
}

export type RunOutcome = "success" | "retry";

export type RunReactionSpot = "bottom-left" | "bottom-center" | "bottom-right" | "top-right";

export type RunReactionBuddyId = DuckBuddyId | "bo";

export interface RunFinishedReaction {
  id: number;
  buddy: RunReactionBuddyId;
  sound: string;
  text: string;
  spot: RunReactionSpot;
  outcome: RunOutcome;
}

const RUN_REACTION_SPOTS: readonly RunReactionSpot[] = [
  "bottom-left",
  "bottom-center",
  "bottom-right",
  "top-right",
];

const RUN_SUCCESS_LINES: Record<DuckBuddyId, readonly { sound: string; text: string }[]> = {
  quackers: [
    { sound: "QUACK!", text: "*QUACK!* Clean run! Quackers approves with maximum buoyancy!" },
    { sound: "SQUEAK!", text: "*squeak-quack!* Zero crashes — your code floats like a pro duck!" },
    { sound: "QUACK!", text: "*quack quack!* Looking crisp! Ready to submit or test one more edge case?" },
  ],
  luna: [
    { sound: "MEOW!", text: "*meow!* Boom — clean run!! Luna is doing zoomies across your keyboard!" },
    { sound: "PURR!", text: "*purrrr!* Look at that output! You're totally in the zone!" },
  ],
  whiskers: [
    { sound: "MEW!", text: "*mew!* Smooth execution! Whiskers double-checked the vibes: 10/10." },
    { sound: "PURR!", text: "*purr…* Clean run! Now try a sneaky n = 1 edge case just to be invincible." },
  ],
  socks: [
    { sound: "MRRROW!", text: "*mrrrow!* Two white paws up! That ran smoother than a cat nap." },
    { sound: "MEOW!", text: "*meow~* Nice run! Socks is proudly guarding your output." },
  ],
};

const RUN_RETRY_LINES: Record<DuckBuddyId, readonly { sound: string; text: string }[]> = {
  quackers: [
    { sound: "QUACK!", text: "*quack!* Not quite yet — try again or explain it to Quackers!" },
    { sound: "SQUEAK!", text: "*squeak?* Even grandmasters hit bugs on run #1. Want to duck-debug it?" },
    { sound: "QUACK!", text: "*quack!* That bug is hiding in plain sight — talk it out with me!" },
  ],
  luna: [
    { sound: "MEOW!", text: "*meow!* Oof, tiny plot twist! Shake it off and give it another shot — you've got this!" },
    { sound: "MRROW!", text: "*mrrrow!* Bugs fear persistence! One more tweak and it's AC time!" },
  ],
  whiskers: [
    { sound: "MEW!", text: "*mew!* Every bug is just a clue in disguise. Try again — or let's trace it together!" },
    { sound: "MEOW!", text: "*meow?* Plot twist! Check your loop bounds and give it another run!" },
  ],
  socks: [
    { sound: "MRRROW!", text: "*mrrrow~* Deep breath, stretch your paws, and try again. Socks believes in you!" },
    { sound: "MEOW!", text: "*meow!* The compiler just wanted attention. Poke it back and run again!" },
  ],
};

/**
 * Randomly picks a post-run reaction from either Quackers the rubber duck
 * (~40% of triggers) or one of the three cats (~60%), placed at a random spot
 * in the IDE. On clean runs, Bo the secret ICPC 2018 Beijing panda can also
 * make an unannounced cameo (~3.5% chance, or guaranteed when boTrigger is set).
 */
export function pickRunFinishedReaction(
  outcome: RunOutcome,
  id: number,
  options?: { force?: boolean; rand?: () => number; boTrigger?: boolean },
): RunFinishedReaction | null {
  const rand = options?.rand ?? Math.random;

  if (outcome === "success" && (options?.boTrigger || (!options?.force && rand() < 0.035))) {
    const line = BO_RUN_SUCCESS_LINES[Math.floor(rand() * BO_RUN_SUCCESS_LINES.length)] ?? BO_RUN_SUCCESS_LINES[0];
    const spot = RUN_REACTION_SPOTS[Math.floor(rand() * RUN_REACTION_SPOTS.length)];
    return {
      id,
      buddy: "bo",
      sound: line.sound,
      text: line.text,
      spot,
      outcome,
    };
  }

  if (!options?.force && rand() > 0.78) return null;

  const buddy: DuckBuddyId =
    rand() < 0.42
      ? "quackers"
      : (["luna", "whiskers", "socks"] as const)[Math.floor(rand() * 3)];

  const pool = outcome === "success" ? RUN_SUCCESS_LINES[buddy] : RUN_RETRY_LINES[buddy];
  const line = pool[Math.floor(rand() * pool.length)];
  const spot = RUN_REACTION_SPOTS[Math.floor(rand() * RUN_REACTION_SPOTS.length)];

  return {
    id,
    buddy,
    sound: line.sound,
    text: line.text,
    spot,
    outcome,
  };
}

