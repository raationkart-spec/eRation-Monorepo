/**
 * Curated Hinglish / Hindi / Bengali-romanized <-> English grocery synonym map
 * plus query normalization, expansion, and lightweight fuzzy ranking.
 *
 * Shared single source of truth for both Next.js (`lib/search/synonyms.ts`)
 * and Electron desktop offline POS (`desktop/src/offline/`).
 */

const SYNONYM_GROUPS = [
  // Flours, grains & staples
  ["aata", "atta", "ata", "aaata", "wheat flour", "chakki atta", "gehu", "gehun"],
  ["maida", "refined flour", "all purpose flour", "plain flour"],
  ["besan", "gram flour", "chickpea flour", "chana flour"],
  ["sooji", "suji", "rava", "semolina"],
  ["poha", "chivda", "chira", "flattened rice", "beaten rice"],
  ["chawal", "chaawal", "chaul", "bhaat", "bhat", "rice", "basmati"],
  ["dalia", "daliya", "broken wheat", "cracked wheat"],
  ["sabudana", "sago", "tapioca pearls"],
  ["murmura", "muri", "puffed rice"],
  ["makka", "makki", "bhutta", "corn", "maize"],
  ["jowar", "sorghum"],
  ["bajra", "pearl millet"],
  ["ragi", "nachni", "finger millet"],
  ["oats", "jaee", "jau"],

  // Pulses & lentils (dal)
  ["daal", "dal", "lentils", "pulses"],
  ["toor", "tuar", "arhar", "pigeon pea"],
  ["moong", "mung", "green gram", "mug"],
  ["masoor", "musoor", "mushur", "red lentil"],
  ["chana", "chola", "chickpea", "gram"],
  ["chole", "kabuli chana", "chickpeas", "white chickpea"],
  ["rajma", "kidney beans"],
  ["urad", "udad", "black gram", "biuli"],
  ["lobia", "black eyed peas", "rongi"],
  ["matar", "mator", "peas", "green peas"],

  // Dairy & eggs
  ["doodh", "dudh", "dood", "milk"],
  ["dahi", "doi", "curd", "yogurt", "yoghurt"],
  ["paneer", "panir", "ponir", "cottage cheese"],
  ["ghee", "ghi", "clarified butter"],
  ["makkhan", "makhan", "butter"],
  ["malai", "cream", "fresh cream"],
  ["chhaas", "chaas", "mattha", "buttermilk"],
  ["lassi", "yogurt drink"],
  ["khoya", "mawa", "milk solids"],
  ["anda", "andaa", "dim", "egg", "eggs"],

  // Oils, sweeteners & condiments
  ["tel", "oil", "cooking oil"],
  ["sarson", "sarso", "shorshe", "mustard oil", "mustard"],
  ["nariyal", "narikel", "coconut", "coconut oil"],
  ["moongfali", "mungfali", "peanut", "groundnut"],
  ["til", "sesame"],
  ["namak", "namak", "noon", "nun", "salt"],
  ["sendha namak", "rock salt"],
  ["kala namak", "black salt"],
  ["chini", "cheeni", "cini", "sugar"],
  ["misri", "mishri", "rock sugar"],
  ["gud", "gur", "jaggery", "patali"],
  ["shahad", "shehad", "madhu", "modhu", "honey"],
  ["sirka", "vinegar"],
  ["achar", "achaar", "pickle"],
  ["papad", "papadum"],
  ["imli", "tetul", "tamarind"],

  // Spices & dry fruits
  ["haldi", "holud", "turmeric"],
  ["jeera", "jira", "zera", "cumin"],
  ["mirchi", "mirch", "lonka", "lanka", "chilli", "chili", "pepper"],
  ["hari mirch", "kacha lonka", "green chilli"],
  ["lal mirch", "shukno lonka", "red chilli"],
  ["kali mirch", "golmorich", "black pepper"],
  ["dhania", "dhaniya", "dhone", "coriander"],
  ["adrak", "ada", "ginger"],
  ["lehsun", "lahsun", "lasun", "roshun", "garlic"],
  ["elaichi", "elachi", "elach", "cardamom"],
  ["dalchini", "darchini", "cinnamon"],
  ["laung", "lobongo", "clove", "cloves"],
  ["tejpatta", "tej pata", "bay leaf"],
  ["hing", "asafoetida"],
  ["ajwain", "joan", "carom seeds"],
  ["saunf", "mouri", "fennel"],
  ["methi", "fenugreek"],
  ["rai", "shorshe dana", "mustard seeds"],
  ["kalonji", "kalo jeera", "nigella"],
  ["masala", "moshla", "spice", "spices"],
  ["garam masala", "spice blend"],
  ["kasuri methi", "dried fenugreek"],
  ["amchur", "amchoor", "mango powder"],
  ["kesar", "zafran", "saffron"],
  ["kaju", "cashew", "cashews"],
  ["badam", "almond", "almonds"],
  ["kishmish", "kismis", "raisins"],
  ["pista", "pistachio"],
  ["akhrot", "walnut"],
  ["khajoor", "khejur", "dates"],
  ["makhana", "fox nuts", "lotus seeds"],

  // Vegetables
  ["sabzi", "sabji", "tarkari", "vegetables"],
  ["pyaz", "pyaaz", "piyaz", "peyaj", "onion", "onions"],
  ["aloo", "alu", "potato", "potatoes"],
  ["tamatar", "tometo", "tomato", "tomatoes"],
  ["gobhi", "gobi", "phoolgobhi", "phulkopi", "cauliflower"],
  ["band gobhi", "patta gobhi", "bandhakopi", "cabbage"],
  ["baingan", "begun", "brinjal", "eggplant"],
  ["bhindi", "dherosh", "okra", "ladyfinger"],
  ["gajar", "gajor", "carrot"],
  ["mooli", "mula", "radish"],
  ["palak", "palong", "spinach"],
  ["kheera", "khira", "shosha", "cucumber"],
  ["lauki", "ghiya", "lau", "bottle gourd"],
  ["karela", "korola", "bitter gourd"],
  ["shimla mirch", "capsicum", "bell pepper"],
  ["kaddu", "kumro", "pumpkin"],
  ["nimbu", "neebu", "lebu", "lemon", "lime"],
  ["pudina", "mint"],
  ["chukandar", "beetroot"],
  ["shakarkandi", "sweet potato"],

  // Fruits
  ["phal", "fol", "fruit", "fruits"],
  ["seb", "apel", "apple"],
  ["kela", "kola", "banana"],
  ["aam", "mango"],
  ["santra", "narangi", "komola", "orange"],
  ["angoor", "angur", "grapes"],
  ["anar", "bedana", "pomegranate"],
  ["tarbooz", "tarbuj", "tormuj", "watermelon"],
  ["papita", "pepe", "papaya"],
  ["amrud", "peyara", "guava"],
  ["nashpati", "pear"],
  ["ananas", "anarosh", "pineapple"],

  // Beverages & snacks
  ["chai", "cha", "tea"],
  ["patti", "chai patti", "tea leaves"],
  ["koffee", "kafi", "coffee"],
  ["biscuit", "biskut", "biskoot", "biscuits", "cookies"],
  ["bhujia", "sev", "namkeen", "chanachur", "snack", "snacks"],
  ["papdi", "chips", "wafers"],
  ["sharbat", "syrup", "squash"],
  ["meetha", "mithai", "mishti", "sweets"],
  ["paani", "pani", "jol", "water"],
  ["bread", "pauruti", "pav", "bun"],
  ["jam", "jelly", "spread"],
  ["noodles", "maggi", "pasta", "vermicelli", "sewai"],
  ["sauce", "ketchup", "chatni", "chutney"],

  // Household, laundry & personal care
  ["sabun", "saban", "soap"],
  ["surf", "sarf", "detergent", "washing powder"],
  ["bartan", "dishwash", "dish soap"],
  ["jhadu", "jharu", "broom"],
  ["pocha", "mop", "floor cleaner"],
  ["phenyle", "phenyl", "disinfectant"],
  ["manjan", "toothpaste", "tooth paste"],
  ["brush", "toothbrush"],
  ["shampo", "shampoo"],
  ["tel hair", "hair oil"],
  ["cream", "lotion", "moisturizer"],
  ["mombatti", "candle"],
  ["machis", "matchis", "matchbox"],
  ["agarbatti", "dhup", "incense"],
  ["kapoor", "camphor"],
  ["machar", "mosquito", "repellent", "coil"],
  ["diaper", "pampers", "napkin"],
  ["tissue", "paper towel", "toilet paper"],
];

function buildSynonymMap() {
  const map = new Map();

  for (const group of SYNONYM_GROUPS) {
    const normalizedGroup = group.map((term) => term.toLowerCase().trim()).filter(Boolean);
    for (const term of normalizedGroup) {
      let bucket = map.get(term);
      if (!bucket) {
        bucket = new Set();
        map.set(term, bucket);
      }
      for (const peer of normalizedGroup) {
        bucket.add(peer);
      }
    }
  }

  const frozen = new Map();
  for (const [key, values] of map.entries()) {
    frozen.set(key, Array.from(values));
  }
  return frozen;
}

const HINGLISH_SYNONYMS = buildSynonymMap();

function stripDiacritics(input) {
  return input.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function collapseRepeatedLetters(token, maxRepeat) {
  const pattern = new RegExp(`([a-z])\\1{${maxRepeat},}`, "g");
  return token.replace(pattern, (_, ch) => ch.repeat(maxRepeat));
}

function normalizeText(input) {
  return stripDiacritics(input)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function expandQuery(q) {
  const normalized = normalizeText(q);
  if (!normalized) return [];

  const results = new Set();
  const addPhraseAndWords = (phrase) => {
    const clean = phrase.trim();
    if (!clean) return;
    results.add(clean);
  };

  const phraseVariants = [
    normalized,
    collapseRepeatedLetters(normalized, 2),
    collapseRepeatedLetters(normalized, 1),
  ];
  for (const variant of phraseVariants) {
    addPhraseAndWords(variant);
    const synonyms = HINGLISH_SYNONYMS.get(variant);
    if (synonyms) {
      for (const syn of synonyms) {
        addPhraseAndWords(syn);
      }
    }
  }

  const tokens = normalized.split(" ").filter(Boolean);
  for (const token of tokens) {
    const variants = [
      token,
      collapseRepeatedLetters(token, 2),
      collapseRepeatedLetters(token, 1),
    ];
    for (const variant of variants) {
      addPhraseAndWords(variant);
      const synonyms = HINGLISH_SYNONYMS.get(variant);
      if (synonyms) {
        for (const syn of synonyms) {
          addPhraseAndWords(syn);
        }
      }
    }
  }

  return Array.from(results);
}

function damerauLevenshtein(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2][j - 2] + cost);
      }
      dp[i][j] = val;
    }
  }

  return dp[m][n];
}

function scoreMatch(product, terms) {
  if (!terms || terms.length === 0) return 0;

  const nameNorm = normalizeText(product.name || "");
  const nameWords = nameNorm ? nameNorm.split(" ") : [];
  const brandNorm = normalizeText(product.brand || "");
  const tagNorms = (product.tags || []).map((t) => normalizeText(t)).filter(Boolean);
  const codeNorms = [product.barcode, product.itemCode, product.slug]
    .map((v) => (v ? v.toLowerCase().trim() : ""))
    .filter(Boolean);

  let bestScore = 0;

  for (const rawTerm of terms) {
    const term = normalizeText(rawTerm);
    if (!term) continue;

    if (codeNorms.some((c) => c === term || c.includes(term))) {
      bestScore = Math.max(bestScore, 95);
    }

    if (nameNorm.startsWith(term)) {
      bestScore = Math.max(bestScore, 100);
      continue;
    }

    if (nameWords.some((w) => w === term)) {
      bestScore = Math.max(bestScore, 80);
      continue;
    }
    if (nameWords.some((w) => w.startsWith(term))) {
      bestScore = Math.max(bestScore, 70);
      continue;
    }
    if (nameNorm.includes(term)) {
      bestScore = Math.max(bestScore, 55);
      continue;
    }

    const matchesBrand = brandNorm && (brandNorm === term || brandNorm.includes(term));
    const matchesTag = tagNorms.some((tag) => tag === term || tag.includes(term));
    if (matchesBrand || matchesTag) {
      bestScore = Math.max(bestScore, 40);
      continue;
    }

    if (term.length >= 4) {
      const fuzzyHit = nameWords.some(
        (w) => w.length >= 4 && Math.abs(w.length - term.length) <= 1 && damerauLevenshtein(w, term) <= 1
      );
      if (fuzzyHit) {
        bestScore = Math.max(bestScore, 20);
      }
    }
  }

  return bestScore;
}

module.exports = {
  HINGLISH_SYNONYMS,
  expandQuery,
  damerauLevenshtein,
  scoreMatch,
  normalizeText,
};
