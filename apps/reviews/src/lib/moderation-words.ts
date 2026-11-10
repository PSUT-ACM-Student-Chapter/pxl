// Word lists for the comment filter (src/lib/moderation.ts).
//
// Matching is done on NORMALIZED text, so write entries in their plain form:
// lowercase, no diacritics, no tatweel, ا for any alef/hamza form, ي for ى, ه for ة.
// Elongation (شرررموط, fuuuck), spacing (ك س), masking (f*ck), lookalike
// characters and Franco digit spellings are handled by the matcher, so you
// don't need to list those variants.
//
//  EXACT: matched as a whole word, also with Arabic attached prefixes
//         (و ف ب ل ال يا) and pronoun suffixes (ك ي ه ها كم هم), and English
//         plural/verb endings (s, es, ed, ing, er). Use for short words that
//         appear inside clean words (كس is inside كسر "break").
//  STEMS: matched anywhere inside a word. Only for long, unambiguous roots.
//  PHRASES: matched across spaces ("kill yourself", "يخرب بيتك").
//
// English profanity and slurs come from the `obscenity` package; the English
// lists here only add personal insults and chat abbreviations it lacks.

export const EN_EXACT = [
  // insults
  "idiot", "idiotic", "moron", "moronic", "imbecile", "cretin", "stupid", "stupidest", "dumb", "dumbest",
  "dumbass", "jackass", "smartass", "asshat", "asswipe", "dumbo", "loser", "scum", "scumbag", "jerk", "clown", "pathetic", "worthless", "trash",
  "freak", "creep", "donkey", "pig", "retard", "retarded", "ugly", "fatass",
  "braindead", "brainless", "knobhead", "bellend", "muppet", "twit", "numbnuts", "nitwit", "dimwit", "halfwit",
  "dunce", "buffoon", "simpleton", "dipshit", "shithead", "asshat", "jackass", "imbecilic", "incompetent",
  // core profanity (also in obscenity; listed so reversed/masked/doubled spellings match)
  "fuck", "fucked", "fucker", "fucking", "fuckface", "fuckhead", "fuckwit", "fuckin", "motherfucker", "motherfucking", "mofo", "mf", "mfer",
  "shit", "shitty", "bullshit", "bitch", "bitches", "asshole", "cunt", "pussy", "twat", "wank", "bollock",
  // slurs (also in obscenity; listed here so doubled-letter spellings are caught)
  "nigger", "nigga", "faggot", "fag", "dyke", "tranny", "chink", "spic", "kike", "wetback", "raghead",
  "towelhead", "paki", "coon",
  // profanity spellings obscenity misses
  "wtf", "stfu", "gtfo", "kys", "fk", "fck", "fcking", "fking", "fkn", "fuk", "fuking", "fukin", "phuck", "phuk",
  "biatch", "beyotch", "bish", "sht", "shyt", "azz", "arse", "arsehole", "bollocks", "wanker", "tosser", "prick",
  "douche", "douchebag", "bastard", "slut", "whore", "hoe", "thot", "skank", "cock", "dickhead", "penis",
  "sheeit", "sheit", "shiet", "sheeeit", "beetch", "biotch", "beyatch", "beatch", "fawk", "fook", "phuq", "fuq",
  "smd", "neckbeard", "smoothbrain", "dogwater", "fucktard", "cocksucker", "dicksucker", "cumstain", "jizz",
  "vagina", "tits", "boobs",
];

export const EN_PHRASES = [
  "kill yourself", "go die", "go to hell", "shut up", "shut the hell up", "screw you", "piss off", "get lost",
  "son of a bitch", "suck my", "eat shit", "drop dead", "rot in hell", "burn in hell", "suck a fat one",
  "smooth brain", "old fart", "waste of sperm", "waste of oxygen", "waste of space", "waste of air", "sod off",
  "bugger off", "uninstall life", "uninstall yourself", "beat the hell out", "beat the shit out", "beat the crap out",
  // threats
  "i will beat you", "ill beat you", "i'll beat you", "beat you up", "i will kill", "ill kill", "i'll kill",
  "kill you", "hurt you", "break your face", "break your head", "break your neck", "break your legs", "smash your face",
  "smash his", "smash her", "knock your teeth", "teeth knocked", "punch you", "slap you",
  "find you after", "watch your back", "make you regret", "you will regret", "you'll regret", "i know where you",
];

// "you rat", "slimy snake", "this cow of a trainer": animal words count as
// insults only next to these words, so "snake game" and "rat in a maze" pass.
// Words that are insults only in insulting context ("you hack", "what a pos")
// because they are normal elsewhere ("hack the problem", "POS tagging", "snake game").
export const EN_ANIMALS = [
  "rat", "snake", "cow", "ape", "pig", "dog", "monkey", "goat", "cockroach", "worm", "parasite", "leech", "donkey",
  "swine", "hyena", "weasel", "jackal", "vermin",
];
export const EN_CONTEXT_NOUNS = ["pos", "sob", "hack", "npc", "fraud", "joke", "clown"];
export const EN_ANIMAL_CUES = ["you", "u", "ur", "youre", "you re", "such a", "what a", "absolute", "total", "complete", "slimy", "dirty", "filthy", "stupid", "ugly", "whole"];

export const AR_EXACT = [
  // sexual / genital
  "كس", "كص", "زب", "زبر", "ايري", "ايرك", "ايره", "طيز", "نيك", "انيك", "بنيك", "ينيك", "منيك", "نياك", "نايك", "قحبه", "قحاب", "عاهر",
  "عاهره", "شرموط", "عرص", "لوطي", "لبوه", "زاني", "زانيه", "متناك", "منيوك", "ديوث", "مخنث", "معرص",
  // crude
  "خرا", "خره", "زق", "تفو", "زباله",
  // animal / intelligence insults
  "حمار", "حمير", "حماره", "جحش", "بغل", "كلب", "كلاب", "كلبه", "خنزير", "خنازير", "حيوان", "حيوانات", "بهيمه",
  "تيس", "غبي", "اغبي", "اغبياء", "غبيه", "اهبل", "هبل", "هبله", "عبيط", "عبيطه", "اهطل", "حقير", "حقيره", "سافل",
  "سافله", "سفله", "منحط", "تافه", "تافهه", "حيوانه", "قذر", "قذره",
  "مغفل", "مغفله", "متخلف", "متخلفه", "متخلفين", "خايس", "خايسه", "معفن", "معفنه", "عفن", "نذل", "انذال",
  "صرصار", "صراصير", "بقره", "بقر", "عتل", "هبيل", "هبيله", "وقح", "وقحه", "مقرف", "مقرفه", "فاجر", "فاجره",
  "نجس", "انجس", "حثاله", "مفعوص", "لكع", "داشر", "زامل", "جاهل", "جهله", "وسخ", "وسخه",
  "زفت", "قرد", "قرود", "ثور", "خروف", "دابه", "بهيم", "حقراء", "اوسخ", "منيوكه", "شرموطه", "خولات",
  "معاق", "اهطل", "دلخ", "طرطور", "تيوس", "بغال", "جحاش", "خنيث", "داعوس", "دعوس", "دعاوس", "عكروت",
  "عكاريت", "منعرص", "وطي", "اعرج", "مقزز", "اتفه", "تناك", "منتاك", "شرموطات", "منايك", "متناكين", "تفه",
  // curses
  "يلعن", "لعنه", "ملعون", "انقلع", "ابن الحرام", "ينعل", "ينعلك", "ينعن", "انقبر", "تنقبر", "يقطعك",
];

export const AR_STEMS = [
  "شرموط", "شراميط", "منيوك", "متناك", "معرص", "قحبه", "عاهره", "ديوث", "مخنث", "نياك", "كسمك", "كسامك", "كسختك",
  "كساختك", "كسخت", "كصمك", "زبري", "طيزك", "يلعنك", "يلعنكم",
];

export const AR_PHRASES = [
  // harm-wishes, threats, self-harm instructions
  "الله ياخذك", "الله لا يوفقك", "الله لا يسامحك", "الله يقطعك", "الله ينتقم", "يقطع عمرك", "روح موت", "موت يا",
  "روح انتحر", "انتحر", "بكسر راسك", "بكسرلك", "بكسر وجهك", "بطلعلك عيونك", "بقلعلك عيونك", "بذبحك", "بدبحك",
  "رح اذبحك", "بقتلك", "رح اقتلك", "باقتلك", "بضربك", "رح اضربك", "بتشوف شو بصير", "بطخك", "مريض نفسي",
  "اشرب من البحر", "قليل الادب", "قليل ادب", "عديم الادب", "عديم الفايده", "عديم الاخلاق", "حثاله المجتمع",
  "ما بسوى قرش", "صفر على الشمال", "ستين كلب", "ابن ستين", "يا خول", "انت خول", "يا خولات", "روح تربى", "ينعل ابو",
  "يا ساقط", "انت ساقط", "انت جزمه", "يا جزمه", "ابن الجزمه", "تفو عليك", "روح تناك",
  "ينعل ابوك",
  "كس امك", "كس اختك", "كس ام", "ابن الكلب", "ابن كلب", "ابن الحرام", "ابن حرام", "ولد حرام", "ابن الشرموطه",
  "يخرب بيتك", "يلعن ابوك", "يلعن امك", "يلعن دينك", "يلعن شرفك", "كول خرا", "يا حيوان", "يا كلب", "يا حمار",
];

// Threats, doxxing, self-harm harassment and harm-wishes, as patterns over
// normalized text (lowercase, punctuation → spaces, Arabic letters unified).
export const THREAT_PATTERNS = [
  // English
  String.raw`\b(kill|hang|neck|off|end|shoot|stab|unalive|delete) (your ?self|ur ?self|urself|yourself)\b`,
  String.raw`\b(go|pls|please|just|plz) (die|kys|jump off|off yourself|neck yourself|hang yourself)\b`,
  String.raw`\b(hope|wish|pray) (you|u|ur|he|she) (die|dies|crash|crashes|choke|chokes|rot|rots|suffer|get hit|gets hit|get cancer|burn)\b`,
  String.raw`\b(i ?will|i ?ll|ill|im gonna|i m gonna|imma|ima|gonna|we ?ll|we will|i swear i ll|i swear ill) (beat|hurt|kill|punch|slap|stab|shoot|smash|dox|doxx|leak|jump|wreck|murder|strangle|choke|break) (you|u|ur|your|him|her|them|his|ya)\b`,
  String.raw`\b(dox|doxx|doxing|doxxing|doxed|doxxed)\b`,
  String.raw`\b(know|found|find|got|have|post|leak|share|spread|publish|send) (where (you|u) live|ur address|your (home |house )?address|your (phone )?number|your house)\b`,
  String.raw`\bshow up (at|to) (your|ur) (house|home|place|door)\b`,
  String.raw`\bchoke on (your|ur|it|my)\b`,
  // Arabic
  String.raw`(روح|قوم|يلا|بس) (اقتل|قتل|اشنق|شنق|ارمي|ارم|انتحر|موت|اشرب سم|اشرب مبيد|ولع ب|احرق) ?(حالك|نفسك|روحك)?`,
  String.raw`(اقتل|اشنق|شنق|ارمي) (حالك|نفسك|روحك)`,
  String.raw`(بكسر|اكسر|بكسرلك|اكسرلك|بقطع|اقطع|بقطعلك|بقلع|بقلعلك|بفقع|بفقعلك|بطلع|بطلعلك|بدعس|بخلع|بخلعلك|بفتح|بشق) ?(لك )?(راسك|رجلك|رجليك|ايدك|ايديك|وجهك|سنانك|اسنانك|رقبتك|لسانك|عيونك|عينك|ضهرك|ظهرك|خشمك|بطنك|راس)`,
  String.raw`(بعرف|عارف|بنعرف|نعرف|اعرف) (وين|فين|وين ما|انو وين) (بتسكن|ساكن|بتعيش|بيتك|بتنام|تسكن|تعيش)`,
  String.raw`(بعرف|عارف|بنعرف) (بيتك|عنوانك|مدرستك|رقمك|اهلك)`,
  String.raw`(انشر|بنشر|رح انشر|بنزل|انزل|بفضح|افضح|رح افضح) (رقمك|عنوانك|صورك|صورتك|اسمك|بياناتك)`,
  String.raw`(بطلعلك|بجيك|بجيلك|بستناك|رح اجيك|بنجيك) (ع|على|عال|عند)? ?(البيت|بيتك|بيت|بابك|باب البيت|الجامعه)`,
  String.raw`(هديلك|رح تاكل|بتاكل|باكلك) علقه`,
  String.raw`الله (ياخذك|ياخدك|يبتليك|يحرقك|يشلك|يعميك|يقطعك|يكسرك|ينتقم منك|لا يوفقك|لا يسامحك|لا يردك|ياخذ عمرك|ياخد عمرك|ياخذ روحك)`,
  String.raw`(يعطيك|يجيك|يصيبك|يبتليك ب) ?مرض`,
  String.raw`مرض ما (بت|ت)?شف`,
  String.raw`(طز|طظ|تز) (فيك|عليك|فيكم|بيك)`,
  String.raw`(يحرق|يلعن|ينعل|يخرب) (دينك|ربك|اختك|امك|ابوك|شرفك|عرضك)`,
  // Franco
  String.raw`\b(ro7|roh|rou7|rooh|ro2|rou?h) (mot|mout|moot|ent7er|ent7ar|en7ar|entaher|e2tol 7alak|o2tol 7alak|2tol 7alak|eshrab mbeed|eshrab sam|ishrab sam|ermi 7alak|shno2 7alak|nik 7alak|tnak|itnak|el3an 7alak|il3an 7alak)\b`,
  String.raw`\b(ba|b|ra7 a|ha|7a)?(kasser|ksser|ksr|kser|kaser)(lak)? (ras|rasak|rask|wejhak|rejlak|eidak)\b`,
  String.raw`\b(ba|b|ana b)?(3ref|a3ref|3rf|a3rf) (wen|fen|wein) (btoskon|saken|beitak|betak|bt3esh)\b`,
  String.raw`\bnik (mok|omak|ommak|7alak|okhtak|ekhtak|o5tak|abook|abok|rabak|rabbak|dinak|deenak|zamel)\b`,
  String.raw`\ballah (ya5od|yakhod|ya5ud|yekhod|yakhed|ya5ed) (3omrak|ro7ak|rou7ak|rohak|omrak)\b`,
  String.raw`\b(tozz|tuz|toz) (feek|fik|3aleek|3leek|3lik)\b`,
  String.raw`\b(wld|weld|ould|wlad) (l |el |l|el)?(kelba|9a7ba|qahba|kahba|zana)\b`,
  String.raw`\b(ibn|ebn|ben) (el |al |l |el|al|l)?(gazma|jazma|kalb|kelb|klb|sharmoota|3ahra|7aram|haram|zana)\b`,
  String.raw`\b(enta|inta|ya|enti|inti|ent|int) (gazma|jazma|k[ou]+s+|5aw+al|khaw+al|kalb|kelb)\b`,
];

// Franco / Arabizi. Digits are letters here (7 ح, 3 ع, 5 خ, 2 ء, 8 غ, 9 ق, 6 ط),
// and the matcher also tries the spelled-out forms (7→h, 5→kh, 3/2→ removed).
export const FRANCO_EXACT = [
  "kosomak", "kossomak", "kusomak", "kosomk", "kosokhtak", "kosukhtak",
  "zeb", "zib", "zebi", "zibi", "zobr", "zibr", "ayri", "ayre", "eyri", "tiz", "teez", "tizak", "teezak", "tezak",
  "neek", "niik", "aneek", "anik", "baneek", "nayek", "nayk", "manyak", "manyok", "manyouk", "manyook",
  "metnak", "mitnak", "metnaka", "sharmoota", "sharmota", "sharmouta", "sharmuta", "sharmoot", "sharameet",
  "a7ba", "2a7ba", "q7ba", "qa7ba", "ahba", "kahba", "9a7ba", "3ahra", "aahra",
  "m3ars", "me3ares", "m3ares", "dayooth", "dayouth", "dayyoos", "khara", "5ara", "khra",
  "a7a", "yel3an", "yil3an", "yla3an", "yl3an", "la3an", "la3na", "mal3oon",
  "7mar", "hmar", "7mara", "hmara", "7umar", "7meer", "hmeer", "ja7sh", "jahsh", "ba8l", "baghl", "5anzeer", "khanzeer", "khanzir",
  "7ayawan", "hayawan", "7aywan", "bhime", "bheeme", "ghabi", "8abi", "ghaby", "ghabe", "8aby", "ghabiya", "ghabye", "8abye", "ahbal", "2hbal",
  "habal", "3abeet", "abeet", "ahtal", "7a2eer", "ha2eer", "haqeer", "tafeh", "tafih", "zbale", "zbaleh", "zebala", "sharmoota", "manyouka", "metnaka",
  "tfu", "tfo",
  "me8affal", "mghaffal", "m8affal", "mt5allef", "mte5allef", "mitkhalef", "mtkhalef", "mot5alef", "5ayes", "khayes",
  "m3affen", "m3affan", "m3afen", "sarsoor", "sarsar", "ba2ara", "ba2ra", "3atal", "hbeil", "habeel", "hbeel",
  "wa2e7", "wa27", "me2ref", "mo2ref", "m2ref", "mqref", "najes", "najis", "7esale", "7usala", "hothala",
  "maf3ous", "laka3", "dasher", "zamel", "jahel", "sa2et", "sa2ta", "wse5", "wiskh", "wesekh", "zift", "zeft",
  "2erd", "kerd", "louti", "loti", "luti", "ma3ras", "m3arras", "ma3arras", "kesom", "kesomak", "kosom",
  "kesomokhtak", "kosomokhtak", "yen3al", "yn3al", "men3al", "yin3al", "zani", "bahime", "ba7ime", "klb", "kleb",
  "m3aq", "ghabee", "ghbi", "ba8el", "baghel", "zebale", "zebaleh", "za2", "zi2",
  "met5allef", "mt5alef", "met5alef", "zballa", "zbala", "zbel", "6eez", "6eezi", "6ez", "6ezak", "6eezak", "m2zz",
  "mo2zez", "m2zez", "wasekh", "2a7ab", "2a7beh", "da3ous", "da3wes", "da3oos", "3ekrout", "3akrout", "3ekroot",
  "3ahr", "hamel", "a3raj", "kba", "9ahba", "qahba", "merd", "merde", "9erd", "qerd", "kelba", "lkelba",
  "bagara", "2a7beh", "sharmoota", "manyake", "nikomak", "nikmok", "zamel", "kha2a", "khara2", "l9erd", "lqerd", "5anzir", "7ayawana", "7mara",
];

// Matched on the consonant skeleton (vowels and Franco digits folded), anywhere
// in a word, so "sharmouuuuta", "kossomak" and "manyooook" are all caught.
export const FRANCO_STEMS = [
  "sharmoot", "sharameet", "manyook", "metnak", "kosomak", "kosokhtak", "dayooth", "khanzeer",
];

export const FRANCO_PHRASES = [
  "ro7 mot", "roh mot", "ro7 moot", "ro7 en7ar", "ro7 ent7ar", "ent7ar", "b2asser rasak", "bkasser rasak",
  "bksr rasak", "bkaser rasak", "b6l3lak 3younak", "bedba7ak", "bdba7ak", "ba2tlak", "b2tlak", "ba2telak",
  "bodrbak", "bedrabak", "bedrbak", "2alil el adab", "alil el adab", "qalil el adab", "alil adab", "3adeem el adab",
  "ro7 shrab mn el ba7er", "ya 3ars", "enta 3ars", "ya ars", "ibn klb", "ya klb", "kos okhtak", "nik omak",
  "kos omak", "kos ommak", "kos o5tak", "kos ukhtak", "kos okhtak", "ibn el kalb", "ebn el kalb", "ibn kalb",
  "ya kalb", "ibn el 7aram", "ebn 7aram", "ibn 7aram", "ibn el sharmoota", "yel3an abook", "yel3an abok",
  "yel3an deenak", "yel3an dinak", "yel3an omak", "yi5reb betak", "ya 7mar", "ya hmar", "ya 7ayawan",
];

// Clean words that look like a match after normalization. Never flagged.
export const ALLOW = [
  "shiitake", "shitake", "pussycat", "pussywillow", "cocktail", "cockpit", "peacock", "scunthorpe", "aha", "ftw",
  "kosa", "nike", "nika", "niko", "nik", "dickens", "hancock", "babcock", "penistone", "cockburn", "essex",
  "therapist", "sextet", "grape", "cumulative", "assassin", "assert", "bitmask", "snake", "pigeonhole",
];

// Ambiguous in normal text (kalb is also "heart"), but clearly intentional when
// someone spells them letter by letter or masks them: "k.a.l.b", "ك*لب".
export const SPELLED_ONLY = ["kalb", "kalbi", "3ars", "ars", "nik", "خول", "kos", "koss", "kus", "kuss", "5awal", "khawal", "queer", "dick"];

// Arabic letters people swap to dodge filters. Each listed word is also tried
// with one swap; results that are real everyday words are excluded below.
export const AR_SWAPS: [string, string][] = [["س", "ص"], ["ز", "ظ"], ["ز", "ذ"], ["ك", "ق"], ["ت", "ط"], ["د", "ض"], ["ح", "ه"]];
export const AR_SWAP_EXCLUDE = [
  "قلب", "قلبه", "قلبي", "قلبك", "قس", "عرس", "ذب", "كرد", "بكره", "نزل", "عطل", "طيب", "صب", "قلاب", "انيق", "قص",
  "حبل", "حبله", "بكر", "قرض", "قروض", "منحت", "انزال", "عبيت", "معاك", "معرس", "طفو", "ذق", "عبيته",
];

