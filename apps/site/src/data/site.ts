// Links and copy shared across the page. Content comes from the chapter's
// previous website (psutsc.acm.org) unless noted.

// The chapter's two apps. Each has its own repo in the PSUT-ACM-Student-Chapter
// GitHub organization; this site only links to them (and reads the Arena's
// public contest calendar, see src/lib/upcoming.ts).
export const ARENA_URL = "https://arena.psutacm.com";
export const REVIEWS_URL = "https://reviews.psutacm.com";

// Shown as buttons in "SAY HI" and in the footer. The first entry is also the
// "Follow us" step in "JOIN THE CHAPTER", so keep Instagram first.
export const SOCIAL = [
  { label: "Instagram · @psutacm", short: "Instagram", href: "https://www.instagram.com/psutacm/" },
  { label: "Facebook · psutacmsc", short: "Facebook", href: "https://www.facebook.com/psutacmsc/" },
];

export const MAP_URL = "https://www.google.com/maps/search/?api=1&query=Princess+Sumaya+University+for+Technology";

export const STORY =
  "ACM has established Student Chapters to provide an opportunity for students to play a more active role in the Association and its professional activities. More than 500 colleges and universities throughout the world participate in the ACM Student Chapter Program, whose aims are to enhance learning through exchange of ideas among students, and between established professionals and students.";

export const MISSION = [
  "In the past few years, we came to realize that Computer Science in Jordanian households is associated with words and terms like “Code”, or “an employee who writes computer code for a living”. This really sounds bizarre now that we are studying this science!",
  "And so we set our mission to face the false portrait our community perceives Computer Science as. We want to show our community that Computer Science is indeed a Science, like Physics, or Astronomy! And computers are just the tool! You do not need to write code to use Computer Science, it is everywhere!",
];

/** The four numbers in the navy bar under the hero. Keep it at four (it's a 2×2 / 4-column grid). */
export const STATS = [
  { value: "2014", label: "founded" },
  { value: "3", label: "ICPC World Finals teams" },
  { value: "3×", label: "ACPC champions" },
  { value: "#1", label: "IEEEXtreme worldwide" },
];

/** The scrolling amber highlights bar. Order doesn't matter much; it loops. */
export const TICKER = [
  "★ IEEEXtreme 14.0 · 1st worldwide · Aurora",
  "★ ACPC 2019 · 1st & 2nd place · Aurora & 3legs",
  "★ ACPC 2021 · 1st place · Barely Legal",
  "★ ACM Excellence Award 2016 · Outstanding Community Service",
  "★ ICPC World Finals · 2014 · 2016 · 2018",
  "★ JCPC 2019 · 4 teams in the top 10",
  "★ IEEEXtreme 13.0 · 2 teams in the world top 10",
];

/** What the chapter runs, all taken from the storyline. */
export const PROGRAMS = [
  {
    icon: "⌨",
    title: "Trainings",
    text: "Problem-solving trainings from beginner to intermediate levels. Session A teaches the theory; session B is for solving problems on it.",
  },
  {
    icon: "🏁",
    title: "Coding Marathon",
    text: "PSUT's biggest ICPC-style contest, held every year since 2014 to get teams ready for the JCPC and AmmanCPC.",
  },
  {
    icon: "🐣",
    title: "Mini Coding Marathon",
    text: "An ICPC-style contest for students with no competitive programming experience, with problems written by senior students.",
  },
  {
    icon: "🌙",
    title: "Coding Night",
    text: "Sit together in groups, solve problems on what you learned in training, and argue about ideas.",
  },
  {
    icon: "🎤",
    title: "Tech Talks",
    text: "Engineers and researchers on careers, machine learning, game development, Git and more, often with other PSUT clubs.",
  },
  {
    icon: "☪",
    title: "Ramadan Coding Marathon",
    text: "A new problem every day of Ramadan with a daily leaderboard, open to all Arab competitive programmers.",
  },
  {
    icon: "🧒",
    title: "Codability",
    text: "Our outreach for school students since 2014: problem solving, Python, Arduino and more. Over 200 registered in 2017.",
  },
  {
    icon: "🏕",
    title: "Hackathons & camps",
    text: "Local Hack Day with ACM JU and Major League Hacking, and Summer Coding Camps for students from all over Jordan.",
  },
];

/** Questions in FAQ.TXT, in this order. `q` must be unique (it's the React key). */
export const FAQ = [
  {
    q: "Do I need experience to join?",
    a: "No. Trainings start at the beginner level, and the Mini Coding Marathon is made for students who have never done competitive programming.",
  },
  {
    q: "What is competitive programming?",
    a: "Solving algorithmic problems against the clock, alone or in teams of three. It is what contests like the ICPC, ACPC, JCPC and IEEEXtreme test, and it is great practice for technical interviews.",
  },
  {
    q: "How do I track my progress?",
    a: "Sign in to PXL Arena with your PSUT Google account and link your Codeforces handle. You get on the PSUT scoreboards, can duel other members, and can follow PSUT live during Codeforces rounds.",
  },
  {
    q: "Graduated? Can I still use the Arena?",
    a: "Yes. Ask the committee to add your personal email and you can keep competing with your old teammates.",
  },
  {
    q: "Are the lecture reviews really anonymous?",
    a: "Yes. PXL Reviews never asks who you are. Trainers only see averages and comments, so be honest and kind.",
  },
];
