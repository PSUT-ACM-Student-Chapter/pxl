// The chapter's storyline, carried over from psutsc.acm.org/story.php.
// Years are newest first (the first one is open by default), and moments
// within a year are newest first too. `star` marks the big moments with ★;
// `list` adds bullet points under `text`; `photo` is a path under public/.

export type Moment = { month: string; title: string; text?: string; list?: string[]; star?: boolean; photo?: string };
export type Year = { year: number; moments: Moment[] };

export const TIMELINE: Year[] = [
  {
    year: 2022,
    moments: [
      { month: "October", star: true, title: "13th worldwide at IEEEXtreme 16.0", text: "Team “MEOWWW” placed 13th worldwide and 1st in Jordan." },
      { month: "October", title: "JCPC: 1st and 4th", text: "Teams “Welcome to A CBC” and “Ahlam el aser” placed 1st and 4th in the JCPC." },
      { month: "October", title: "Big Tech Q&A panel", text: "With GDSC PSUT, a Q&A panel with students who interned at Big Tech companies.", photo: "/photos/bigtech-qa.webp" },
      { month: "May", title: "Coding Marathon IX", text: "The annual ICPC-style problem-solving contest, on campus for students of all levels. Problems written by Thabit's team." },
      { month: "May", title: "Mini Coding Marathon VI", text: "Back on campus for the first time in two years: an ICPC-style contest for students with no competitive programming experience, with problems by senior students." },
      { month: "April", star: true, title: "The first Ramadan Coding Marathon", text: "A new problem every day of Ramadan with a daily leaderboard for the first 10 solvers, hosted on Thabit.io and open to all Arab competitive programmers." },
      { month: "March", title: "Tech Talk: Introduction to Git and GitHub", text: "Under the theme “Skills for Software Engineers”, by Amer Jarrar and Mohammad Rimawi." },
      { month: "February", title: "Warm-up contest", text: "A warm-up contest for our members before the new semester." },
    ],
  },
  {
    year: 2021,
    moments: [
      { month: "December", star: true, title: "ACPC 2021 champions", text: "Our teams’ results at the Africa & Arab Collegiate Programming Championship:", list: ["1st place: Barely Legal (Mohammad Kilani, Abdel-aziz Hamdan, Motasem Alkayed)", "45th place: 7x13x19 (Asem Tuffaha, Ahmad Hammoudeh, Laith Saqqa)"] },
      { month: "December", star: true, title: "Coding Night begins", text: "A practical session where students sit together in groups, solve problems on the topics from their training, and discuss ideas." },
      { month: "December", title: "Problem Solving Crash Course", text: "With the Data Science Department, a crash course for Data Science students." },
      { month: "November", title: "First Tech Talks: Career Path", list: ["“Know Your Tech Career”, with the Cyber Security Club, Data Science Club, Google Developer Student Club and the IEEE PSUT Student Branch", "“Game Development in Jordan” by Mustafa Sweidan, Head of Studio at Chick Mania Entertainment"] },
      { month: "October", title: "Trainings split into sessions A and B", text: "Beginner, Skillful and Intermediate trainings started, now split into a theory session (A) and a problem-solving session (B)." },
      { month: "July", title: "Coding Marathon VIII", text: "Held online due to the Covid quarantine.", list: ["1st: Mohammad Kilani", "2nd: Team 3 Sigma Σ (Ahmad Hammoudeh, Laith Saqqa, Asem Tuffaha)", "3rd: Omar Aseer", "4th: Team Shrigma (Abdelaziz Hamdan, Omar Alshuha)", "5th: Rund Rasheed"] },
      { month: "May", title: "Mini Coding Marathon V", text: "Held online due to Covid-19 restrictions.", list: ["1st: Team Lizards (Maen Obaid, Issam Abdoh)", "2nd: Team Matrix (Abdullah Bitar, Zeina Ammourah)", "3rd: Omar Alfawareh", "4th: Team Semicolon (Laith AlKhdour, Hamza AlSaht)", "5th: Tala Ibraheem"] },
    ],
  },
  {
    year: 2020,
    moments: [
      { month: "October", star: true, title: "1st worldwide at IEEEXtreme 14.0", text: "Once again, team “Aurora” set a new record and won first place in the IEEEXtreme 14.0 Global Programming Competition." },
      { month: "August", star: true, title: "Coding Marathon VII goes virtual", text: "The biggest ICPC-style contest PSUT has to offer, preparing students for the JCPC and AmmanCPC, in its first online edition." },
      { month: "July", star: true, title: "Warm-up Contest", text: "To get members ready for the Coding Marathon." },
      { month: "April", title: "Stay-At-Home contest", text: "An online contest for newcomers and beginner and intermediate trainees during the Covid-19 quarantine, in place of the usual Mini Marathon." },
    ],
  },
  {
    year: 2019,
    moments: [
      { month: "December", star: true, title: "ACPC: 1st AND 2nd place", text: "The first university in ACPC history to take first and second place in the same year.", list: ["1st: Team Aurora", "2nd: Team 3legs", "51st: Team Momentum"], photo: "/photos/img4.webp" },
      { month: "December", star: true, title: "First Tech Talk", text: "Wa'el Farhan, director of machine learning at Mawdoo3, on the world of machine learning." },
      { month: "November", star: true, title: "JCPC: 4 teams in the top 10", text: "A new record: four PSUT teams in the top 10, qualifying for the ACPC.", list: ["1st: Team Aurora", "2nd: Team 3legs", "6th: Team Momentum", "7th: Team Good"] },
      { month: "October", star: true, title: "IEEEXtreme 13.0: two teams in the world top 10", text: "Five of the top 100 teams worldwide were from PSUT.", list: ["4th: Team Aurora", "6th: Team Klapaucius", "22nd: Team X", "61st: Team PSUTPSUTPSUTPSUT", "91st: Team Momentum"] },
      { month: "March", star: true, title: "The chapter website launches", text: "Built by the chapter's own members." },
    ],
  },
  {
    year: 2018,
    moments: [
      { month: "December", title: "Local Hack Day", text: "Our first hackathon in Amman, with the ACM JU Student Chapter and Major League Hacking, open to all Jordanian students and professionals." },
      { month: "October", title: "JCPC: 1st and 2nd", text: "Teams “Kalamantina” and “Bad” took first and second place." },
      { month: "October", star: true, title: "4th worldwide at IEEEXtreme 12.0", text: "Team “Aurora” broke the record again." },
      { month: "May", title: "AmmanCPC gold", text: "Teams “Bad” and “Kalamantina” won gold (1st and 2nd); “YaRajaie2.0” took silver (6th)." },
      { month: "April", star: true, title: "ICPC Africa & Middle East Champions", text: "Team “Aurora” received the ICPC Africa and Middle East Champions Award, placing 58th at the World Finals." },
    ],
  },
  {
    year: 2017,
    moments: [
      { month: "November", star: true, title: "Off to the ICPC World Finals (Beijing)", text: "Team “Aurora” placed 4th at the ACPC, the third PSUT team ever to reach the World Finals." },
      { month: "October", title: "13th worldwide at IEEEXtreme 11.0", text: "Team “Aurora”." },
      { month: "October", title: "JCPC champions", text: "Team “Aurora” won the JCPC, with 3 more PSUT teams in the top 10." },
      { month: "August", title: "AmmanCPC: 1st and 2nd", text: "Teams “Aurora” and “Lab104” took the top two places, with 6 PSUT teams in the top 10." },
      { month: "July", title: "Codability grows", text: "Over 200 school students registered, with courses in problem solving, Python, Arduino and more." },
      { month: "March", title: "The first Mini Coding Marathon", text: "A contest for trainees to sharpen their skills before the season's competitions." },
    ],
  },
  {
    year: 2016,
    moments: [
      { month: "November", title: "ACPC Steadfast Programmers Award", text: "Team “NotGoodEnoughYet”, the top Jordanian team at the ACPC." },
      { month: "October", star: true, title: "8th worldwide at IEEEXtreme 10.0", text: "Team “MasterSamurai”, first among all Jordanian teams." },
      { month: "July", title: "Thank you, Dr. Ibrahim Al-Bluwi", text: "Our supervisor and biggest supporter left PSUT for a career at Princeton University." },
      { month: "June", star: true, title: "ACM Excellence Award", text: "2015/2016 winner for Outstanding Community Service among all ACM student chapters worldwide." },
      { month: "May", star: true, title: "ICPC World Finals (Phuket)", text: "Team “EarlGrey”, the second team ever to represent PSUT and Jordan at the World Finals." },
    ],
  },
  {
    year: 2015,
    moments: [
      { month: "November", title: "ACPC silver medal", text: "Team “EarlGrey” placed 4th." },
      { month: "July", title: "AmmanCPC: 1st and 2nd", text: "Teams “AbdullaYa3onak” and “BetaVinci”." },
      { month: "June", title: "The first Summer Coding Camp", text: "For all Jordanian students, held at ASU." },
      { month: "May", title: "Coding Marathon II", text: "Joined by JOI students who had topped the JOI after training with our members." },
    ],
  },
  {
    year: 2014,
    moments: [
      { month: "November", title: "JCPC: 1st, 2nd, 6th and 7th of 92 teams", text: "Teams “42”, “3G”, “BetaVinci” and “1337Skills”." },
      { month: "August", title: "Codability is founded", text: "Children and high-school students learn to code." },
      { month: "June", star: true, title: "First Jordanian team at the ICPC World Finals", text: "Team “Need for Speed” made it to the World Finals in Russia." },
      { month: "May", star: true, title: "The chapter is born", text: "The ACM PSUT Student Chapter was established, and announced its first activity: the first Coding Marathon." },
    ],
  },
];

/** Arcade "high score" table: the chapter's biggest results. The first row is highlighted in amber. */
export const HIGH_SCORES = [
  { rank: "1ST", who: "Aurora", what: "IEEEXtreme 14.0 · worldwide", year: 2020 },
  { rank: "1ST", who: "Barely Legal", what: "ACPC (Africa & Arab)", year: 2021 },
  { rank: "1+2", who: "Aurora · 3legs", what: "ACPC (Africa & Arab)", year: 2019 },
  { rank: "1ST", who: "PSUT", what: "ACPC (Africa & Arab)", year: 2018 },
  { rank: "58TH", who: "Aurora", what: "ICPC World Finals · Africa & ME Champions", year: 2018 },
  { rank: "4TH", who: "Aurora", what: "IEEEXtreme 13.0 · worldwide", year: 2019 },
  { rank: "8TH", who: "MasterSamurai", what: "IEEEXtreme 10.0 · worldwide", year: 2016 },
  { rank: "13TH", who: "MEOWWW", what: "IEEEXtreme 16.0 · worldwide", year: 2022 },
  { rank: "WF", who: "Need for Speed", what: "First Jordanian team at the ICPC World Finals", year: 2014 },
];
