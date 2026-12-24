// What makes the search understand meaning without AI: a hand-kept list of
// everyday spending topics, the words people use for them (Dutch and English
// here, German and Hungarian in search-lexicon-de-hu.ts), and the shops that
// belong to them. "tuincentrum" finds Intratuin because it
// says so here, and nowhere else. Extending the search is adding a line.

import { DE_HU } from "@/lib/search-lexicon-de-hu";
import { normalizeText, stem } from "@/lib/search-text";

export interface Concept {
  /** What the money was for. Interchangeable: any of these finds all of them. */
  words: string[];
  /**
   * What kind of place it was spent at. Unlike `words`, these find the
   * merchants whatever category the row has: an Intratuin receipt filed under
   * Gifts was still a visit to a garden centre.
   */
  places?: string[];
  /** Spelled the way they should be shown; matched as whole words. */
  merchants: string[];
}

export const CONCEPTS: Concept[] = [
  {
    words: ["boodschappen", "groceries", "levensmiddelen"],
    places: ["supermarkt", "supermarket", "grocery store"],
    merchants: [
      "Albert Heijn", "AH", "Jumbo", "Lidl", "Aldi", "Plus Supermarkt", "Dirk van den Broek", "Dirk",
      "Dekamarkt", "Vomar", "Hoogvliet", "Coop", "Spar", "Nettorama", "Boni", "Poiesz", "Jan Linders",
      "Ekoplaza", "Odin", "Picnic", "Crisp", "Flink", "Getir", "Gorillas", "Marqt", "Makro", "Sligro",
      "Hanos", "Boon's Markt", "Colruyt", "Delhaize", "Carrefour", "Edeka", "Rewe", "Kaufland", "Tesco",
    ],
  },
  {
    words: ["brood", "bread"],
    places: ["bakker", "bakkerij", "bakery"],
    merchants: ["Bakker Bart", "Vlaamsch Broodhuys", "Bakker van Maanen", "Hartog's Volkoren"],
  },
  {
    words: ["uit eten", "eten", "dining out", "dining", "horeca", "lunch", "diner", "dinner", "food"],
    places: ["restaurant", "eetcafe", "bistro", "pizzeria", "brasserie"],
    merchants: ["La Place", "Vapiano", "Happy Italy", "Loetje", "Wagamama", "Van der Valk", "Bagels & Beans"],
  },
  {
    words: ["fastfood", "fast food", "snack", "afhaal", "takeaway", "bezorging", "maaltijdbezorging"],
    places: ["snackbar", "cafetaria", "friettent"],
    merchants: [
      "McDonald's", "Burger King", "KFC", "Domino's", "New York Pizza", "Subway", "Febo", "Kwalitaria",
      "Five Guys", "Taco Bell", "Thuisbezorgd", "Uber Eats", "Deliveroo", "Just Eat", "Takeaway.com", "Smullers",
    ],
  },
  {
    words: ["koffie", "coffee"],
    places: ["koffiebar", "coffee shop", "koffiezaak"],
    merchants: ["Starbucks", "Coffee Company", "Bagels & Beans", "Douwe Egberts", "Nespresso", "Anne & Max", "Doppio", "Costa Coffee", "Simon Levelt"],
  },
  {
    words: ["drank", "drinks", "borrel", "bier", "beer", "wijn", "wine", "alcohol"],
    places: ["kroeg", "cafe", "bar", "pub", "slijterij", "liquor store"],
    merchants: ["Gall & Gall", "Gall", "Mitra", "Slijterij", "Drankgigant", "Heineken", "Brouwerij"],
  },
  {
    words: ["kleding", "kleren", "clothing", "clothes", "mode", "fashion"],
    places: ["kledingwinkel", "kledingzaak", "clothing store"],
    merchants: [
      "Zalando", "H&M", "Hennes", "Zara", "C&A", "Primark", "WE Fashion", "Wehkamp", "ASOS", "About You",
      "Uniqlo", "Mango", "Bershka", "Pull & Bear", "Stradivarius", "Massimo Dutti", "Weekday", "Scotch & Soda",
      "G-Star", "Levi's", "Jack & Jones", "Vero Moda", "Esprit", "Tommy Hilfiger", "Suitsupply", "Zeeman",
      "Wibra", "TK Maxx", "Shein", "Vinted", "Bijenkorf", "Peek & Cloppenburg", "Shoeby", "Costes", "Sissy-Boy",
      "America Today", "Hunkemoller", "Nike", "Adidas", "Van Tilburg", "Ter Stal", "Miss Etam",
    ],
  },
  {
    words: ["schoenen", "shoes", "sneakers"],
    places: ["schoenenwinkel", "shoe store"],
    merchants: ["Omoda", "Van Haren", "Ziengs", "Schuurman", "Manfield", "Foot Locker", "Snipes", "Torfs", "Van Lier", "Nike", "Adidas"],
  },
  {
    words: ["tuin", "garden", "planten", "plants", "bloemen", "flowers"],
    places: ["tuincentrum", "tuincentra", "garden centre", "garden center", "kwekerij", "bloemist", "florist"],
    merchants: [
      "Intratuin", "GroenRijk", "Welkoop", "Boerenbond", "Life & Garden", "Tuinland", "Ranzijn", 
      "De Bosrand", "Coppelmans", "Bakker.com", "Bakker Hillegom", "Fleurop",
      "Bloomon", "Aveve", "Kwekerij", "Hoveniers", "Oosterik", 
    ],
  },
  {
    words: ["klussen", "klus", "verbouwing", "renovation", "gereedschap", "tools", "verf", "paint", "diy"],
    places: ["bouwmarkt", "doe het zelf", "hardware store", "ijzerhandel"],
    merchants: [
      "Gamma", "Praxis", "Karwei", "Hornbach", "Hubo", "Formido", "Multimate", "Toolstation", "Bouwmaat",
      "Bauhaus", "Screwfix", "Brico", "Obi", "Verfwinkel", "Tegelgroep", "Stiho", "Pontmeyer", "Jongeneel",
    ],
  },
  {
    words: ["meubels", "meubilair", "furniture", "interieur", "inrichting", "woonaccessoires"],
    places: ["meubelzaak", "woonwinkel", "furniture store"],
    merchants: [
      "IKEA", "Leen Bakker", "Kwantum", "JYSK", "Loods 5", "Swiss Sense", "Beter Bed", "Woonexpress",
      "Goossens", "Montel", "Rivièra Maison", "Westwing", "Fonq", "VidaXL", "Made.com", "Xenos", "Emma Sleep", "Auping",
    ],
  },
  {
    words: ["elektronica", "electronics", "computer", "laptop", "witgoed", "gadgets"],
    places: ["elektronicawinkel", "electronics store"],
    merchants: ["MediaMarkt", "Media Markt", "Coolblue", "BCC", "Alternate", "Azerty", "Megekko", "Apple Store", "Belsimpel", "EP Electro World", "Amac", "Back Market", "Bax Music"],
  },
  {
    words: ["shoppen", "shopping", "winkelen", "winkels", "aankopen", "online shopping"],
    places: ["warenhuis", "department store", "webshop", "webwinkel"],
    merchants: ["bol.com", "bol", "Amazon", "Hema", "Bijenkorf", "Action", "Blokker", "AliExpress", "Temu", "Etsy", "eBay", "Marktplaats", "Wehkamp", "Flying Tiger", "Sostrene Grene", "Big Bazar", "Klarna", "Zalando"],
  },
  {
    words: ["boeken", "boek", "books", "book"],
    places: ["boekhandel", "boekwinkel", "bookstore"],
    merchants: ["Bruna", "Scheltema", "AKO", "Broese", "Paagman", "The Read Shop", "Kobo", "Audible", "Storytel", "Primera", "Bibliotheek"],
  },
  {
    words: ["speelgoed", "toys"],
    places: ["speelgoedwinkel", "toy store"],
    merchants: ["Intertoys", "Lego", "Top1Toys", "Toychamp", "Lobbes", "Otto Simon"],
  },
  {
    words: ["kinderen", "kids", "children", "baby"],
    places: ["kinderopvang", "opvang", "creche", "childcare", "daycare", "bso"],
    merchants: ["Prenatal", "Babypark", "Baby-Dump", "Kinderopvang", "KidsFoundation", "Partou", "Smallsteps", "Kinderdagverblijf"],
  },
  {
    words: ["huisdier", "huisdieren", "pets", "pet", "hond", "dog", "kat", "cat"],
    places: ["dierenwinkel", "dierenarts", "vet", "pet store"],
    merchants: ["Pets Place", "Zooplus", "Dierenarts", "Dierenkliniek", "Bitiba", "Medpets", "Brekz"],
  },
  {
    words: ["drogisterij", "verzorging", "cosmetica", "make up", "beauty", "toiletries"],
    places: ["drogist", "drugstore", "parfumerie"],
    merchants: ["Kruidvat", "Etos", "Trekpleister", "DA Drogist", "Holland & Barrett", "Douglas", "Ici Paris", "Rituals", "The Body Shop", "Sephora", "Lush", "DM Drogerie", "Rossmann"],
  },
  {
    words: ["haar", "knippen", "haircut"],
    places: ["kapper", "kapsalon", "barbier", "barber", "barbershop", "hairdresser"],
    merchants: ["Brainwash", "Kapsalon", "Hairdresser", "Haarstudio", "Cosmo Hairstyling", "Team Kappers", "AMI Kappers", "Barbershop"],
  },
  {
    words: ["gezondheid", "zorg", "zorgkosten", "health", "healthcare", "medisch", "medical", "medicijnen", "medicine"],
    places: ["apotheek", "pharmacy", "dokter", "doctor", "huisarts", "ziekenhuis", "hospital", "fysio", "fysiotherapeut", "tandarts", "dentist", "opticien", "optician"],
    merchants: [
      "Apotheek", "Huisarts", "Fysio", "Fysiotherapie", "Tandarts", "Tandheelkunde", "Orthodontie", "Infomedics", "Benu",
      "Ziekenhuis", "Specsavers", "Pearle", "Hans Anders", "Eye Wish", "GGD", "UMC", "Medisch Centrum", "Mondzorg", "Famed", "Zilveren Kruis",
    ],
  },
  {
    words: ["verzekering", "insurance", "premie", "zorgverzekering", "health insurance", "autoverzekering"],
    places: ["verzekeraar", "insurer"],
    merchants: [
      "Zilveren Kruis", "VGZ", "CZ", "Menzis", "ONVZ", "DSW", "FBTO", "Interpolis", "Centraal Beheer", "OHRA",
      "Univé", "Nationale Nederlanden", "Aegon", "Allianz", "ASR", "Achmea", "Inshared", "Ditzo", "Anderzorg",
      "Lemonade", "Reaal", "Independer", "DELA", "Monuta", "ZLM", "Klaverblad",
    ],
  },
  {
    words: ["sport", "sporten", "sports", "fitness"],
    places: ["sportschool", "gym", "zwembad", "sportwinkel", "sports club", "sportclub"],
    merchants: ["Basic-Fit", "TrainMore", "Anytime Fitness", "SportCity", "Fit For Free", "David Lloyd", "Decathlon", "Intersport", "Perry Sport", "Aktiesport", "OneFit", "ClassPass", "Urban Sports", "Strava", "CrossFit", "Zwembad", "KNLTB", "KNVB", "Snowworld", "Nike", "Adidas"],
  },
  {
    words: ["benzine", "diesel", "brandstof", "tanken", "fuel", "petrol", "gasoline", "laden", "charging"],
    places: ["tankstation", "pomp", "benzinepomp", "gas station", "petrol station", "laadpaal"],
    merchants: ["Shell", "BP", "Esso", "Texaco", "TotalEnergies", "Tinq", "Tango", "Gulf", "Argos", "Q8", "Avia", "Firezone", "Fastned", "Allego", "Shell Recharge", "Ionity", "Tamoil", "Aral", "Lukoil"],
  },
  {
    words: ["parkeren", "parking"],
    places: ["parkeergarage", "car park"],
    merchants: ["Q-Park", "Parkmobile", "Yellowbrick", "EasyPark", "Interparking", "APCOA", "Parkeren", "P1 Parking", "Parkbee", "MyParking"],
  },
  {
    words: ["auto", "car", "autokosten", "apk", "wegenbelasting", "onderhoud auto"],
    places: ["garage", "autogarage", "autobedrijf", "wasstraat", "car wash"],
    merchants: ["Garage", "Autobedrijf", "KwikFit", "Kwik Fit", "Euromaster", "Profile Tyrecenter", "Halfords", "ANWB", "RDW", "Carglass", "Autotaalglas", "Belastingdienst Auto", "Bovag", "Carwash", "Loogman", "Greenwheels", "MyWheels", "SnappCar", "Sixt", "Hertz", "Europcar"],
  },
  {
    words: ["trein", "train", "openbaar vervoer", "ov", "public transport", "bus", "tram", "metro"],
    merchants: ["NS", "NS Reizigers", "NS Groep", "NS International", "OV-chipkaart", "OVpay", "Translink", "GVB", "RET", "HTM", "Arriva", "Connexxion", "Qbuzz", "Keolis", "EBS", "Transdev", "Eurostar", "Thalys", "Deutsche Bahn", "NMBS", "SNCB", "Flixbus"],
  },
  {
    words: ["fiets", "bike", "bicycle", "fietsen", "cycling"],
    places: ["fietsenmaker", "fietsenwinkel", "bike shop"],
    merchants: ["Swapfiets", "Fietsenwinkel", "Bike Totaal", "Fietsvoordeelshop", "VanMoof", "Mantel", "Futurumshop", "Rijwiel", "Tweewielers", "OV-fiets", "Donkey Republic", "Halfords"],
  },
  {
    words: ["taxi", "deelscooter", "scooter"],
    merchants: ["Uber", "Bolt", "Felyx", "Check Technologies", "GO Sharing", "TCA", "Taxi", "Lyft", "Free Now"],
  },
  {
    words: ["vakantie", "holiday", "vacation", "reizen", "travel", "trip", "reis"],
    places: ["hotel", "camping", "reisbureau", "travel agency", "vakantiepark", "accommodatie", "accommodation"],
    merchants: [
      "Booking.com", "Airbnb", "Expedia", "Hotels.com", "TUI", "Corendon", "Sunweb", "D-Reizen", "Center Parcs",
      "Landal", "Roompot", "Van der Valk", "NH Hotel", "Ibis", "Hilton", "Hostelworld", "ANWB Camping", "Eliza was here",
      "Agoda", "Trivago", "Trip.com", "Natuurhuisje", "Marriott", "Fletcher", "Bastion", 
    ],
  },
  {
    words: ["vlucht", "vluchten", "vliegen", "flight", "flights", "vliegticket", "vliegtickets"],
    places: ["luchthaven", "airport", "airline", "vliegveld"],
    merchants: ["KLM", "Transavia", "Ryanair", "easyJet", "Vueling", "Lufthansa", "British Airways", "Emirates", "Wizz Air", "Norwegian", "Eurowings", "Schiphol", "Eindhoven Airport", "Cheaptickets", "Skyscanner", "Air France"],
  },
  {
    words: ["huur", "rent", "hypotheek", "mortgage", "wonen", "woonlasten", "housing"],
    places: ["verhuurder", "landlord", "woningcorporatie"],
    merchants: ["Vesteda", "Ymere", "Eigen Haard", "De Key", "Rochdale", "Stadgenoot", "Woonbron", "Portaal", "Mitros", "Vestia", "Havensteder", "Woonstad", "Vastgoed", "Obvion", "Florius", "Munt Hypotheken", "Hypotheek", "VvE"],
  },
  {
    words: ["energie", "energy", "stroom", "elektriciteit", "electricity", "gas", "water", "nutsvoorzieningen", "utilities"],
    places: ["energieleverancier", "waterbedrijf"],
    merchants: ["Vattenfall", "Nuon", "Eneco", "Essent", "Greenchoice", "Budget Energie", "Vandebron", "Oxxio", "Engie", "Tibber", "Zonneplan", "Frank Energie", "Pure Energie", "Energiedirect", "Vitens", "Waternet", "Evides", "Dunea", "PWN", "Brabant Water", "WML", "Liander", "Stedin", "Enexis", "Innova Energie"],
  },
  {
    words: ["internet", "telefoon", "phone", "mobiel", "mobile", "bellen", "telecom", "sim only"],
    places: ["provider"],
    merchants: ["KPN", "Ziggo", "Odido", "T-Mobile", "Vodafone", "Tele2", "Simyo", "Lebara", "hollandsnieuwe", "Youfone", "Budget Mobiel", "XS4ALL", "Delta Fiber", "Caiway", "Online.nl", "Freedom Internet", "Simpel", "50plus Mobiel", "Lycamobile"],
  },
  {
    words: ["abonnement", "abonnementen", "subscription", "subscriptions", "streaming"],
    places: ["streamingdienst"],
    merchants: ["Netflix", "Spotify", "Disney+", "Disney Plus", "HBO Max", "Videoland", "Prime Video", "Apple.com/bill", "iCloud", "YouTube Premium", "Google One", "Google Storage", "Viaplay", "NLZIET", "Deezer", "Tidal", "Dropbox", "Adobe", "Microsoft 365", "OpenAI", "ChatGPT", "Anthropic", "Claude.ai", "GitHub", "LinkedIn Premium", "SkyShowtime", "Ziggo Sport", "ESPN", "Audible", "Patreon", "NRC", "Volkskrant", "Het Parool", "Blendle", "FD Mediagroep"],
  },
  {
    words: ["games", "gaming", "game"],
    merchants: ["Steam", "Steamgames", "PlayStation", "Nintendo", "Xbox", "Epic Games", "Game Mania", "Nedgame", "Blizzard", "Riot Games", "GOG", "Roblox"],
  },
  {
    words: ["uitje", "uitjes", "uitgaan", "entertainment", "vrije tijd", "leisure", "concert", "festival", "film", "movie"],
    places: ["bioscoop", "cinema", "theater", "museum", "pretpark", "dierentuin", "zoo", "theme park"],
    merchants: ["Pathé", "Vue Cinema", "Kinepolis", "Tuschinski", "Filmhuis", "Ticketmaster", "Eventim", "TicketSwap", "Efteling", "Walibi", "Artis", "Blijdorp", "Museum", "Museumkaart", "Ziggo Dome", "Paradiso", "Melkweg", "Carré", "Tivoli", "Holland Casino", "Theater", "Duinrell", "Toverland", "Burgers Zoo", "Cineville"],
  },
  {
    words: ["cadeau", "cadeaus", "cadeautje", "gift", "gifts", "present", "presents"],
    merchants: ["Greetz", "Hallmark", "Kaartje2go", "YourSurprise", "Fleurop", "VVV Cadeaukaart", "Bloomon"],
  },
  {
    words: ["donatie", "donaties", "goed doel", "goede doelen", "charity", "donation", "donations"],
    merchants: ["Rode Kruis", "KWF", "UNICEF", "Artsen zonder Grenzen", "WWF", "Wereld Natuur Fonds", "Greenpeace", "Oxfam", "Amnesty", "Hartstichting", "Leger des Heils", "Wikimedia", "GoFundMe", "Plan International", "Natuurmonumenten", "Cliniclowns"],
  },
  {
    words: ["belasting", "belastingen", "tax", "taxes", "gemeentebelasting", "heffing"],
    places: ["belastingdienst", "gemeente", "overheid", "government"],
    merchants: ["Belastingdienst", "Gemeente", "Waterschap", "BSGR", "GBLT", "BsGW", "Cocensus", "CJIB", "Hoogheemraadschap", "Belastingsamenwerking", "SVB", "RDW"],
  },
  {
    words: ["boete", "boetes", "fine", "fines"],
    merchants: ["CJIB", "Parkeerboete", "Naheffing"],
  },
  {
    words: ["school", "studie", "study", "opleiding", "education", "cursus", "course", "collegegeld", "tuition"],
    places: ["universiteit", "university", "hogeschool"],
    merchants: ["DUO", "Dienst Uitvoering Onderwijs", "Universiteit", "Hogeschool", "LOI", "NHA", "NTI", "Udemy", "Coursera", "Studystore", "Duolingo"],
  },
  {
    words: ["salaris", "salary", "loon", "wages", "wage", "paycheck", "inkomen"],
    places: ["werkgever", "employer"],
    merchants: ["Salaris", "Loon", "Salarisbetaling"],
  },
  {
    words: ["sparen", "savings", "spaargeld", "spaarrekening"],
    merchants: ["Spaarrekening", "Oranje Spaarrekening", "Raisin"],
  },
  {
    words: ["beleggen", "beleggingen", "investing", "investments", "aandelen", "stocks", "crypto"],
    places: ["broker"],
    merchants: ["DEGIRO", "Flatex", "Trade Republic", "eToro", "Brand New Day", "Meesman", "Interactive Brokers", "BUX", "Bitvavo", "Coinbase", "Binance", "Kraken", "Saxo", "Peaks", "Northern Trust"],
  },
  {
    words: ["bankkosten", "bank fees", "bank fee", "betaalpakket", "rente", "interest"],
    merchants: ["Kosten Betaalrekening", "Oranjepakket", "BetaalGemak", "Betaalpakket", "Kosten Creditcard", "ICS", "International Card Services", "Debetrente", "Creditrente"],
  },
  {
    words: ["contant", "cash", "contant geld", "geldopname", "opname", "withdrawal"],
    places: ["geldautomaat", "pinautomaat", "atm"],
    merchants: ["Geldmaat", "Geldautomaat", "Geldopname", "ATM", "Cash Withdrawal"],
  },
  {
    words: ["pakket", "verzending", "postzegels", "shipping", "stamps", "post"],
    places: ["postkantoor", "post office"],
    merchants: ["PostNL", "DHL", "DPD", "UPS", "FedEx", "MyParcel", "Sendcloud", "GLS"],
  },
  {
    // The umbrella over fuel, parking, car, train, bike and taxi.
    words: ["vervoer", "transport", "transportation", "mobiliteit"],
    merchants: ["NS", "NS Reizigers", "OVpay", "OV-chipkaart", "Translink", "GVB", "RET", "HTM", "Arriva", "Connexxion", "Qbuzz", "Shell", "BP", "Esso", "Texaco", "TotalEnergies", "Tinq", "Tango", "Q-Park", "Parkmobile", "Yellowbrick", "EasyPark", "Uber", "Bolt", "Swapfiets", "Greenwheels", "Fastned", "Garage"],
  },
];

interface IndexedConcept {
  /** Every word and place, normalized. */
  synonyms: string[];
  merchants: { text: string; label: string }[];
}

export interface ConceptHit {
  concept: IndexedConcept;
  /** The typed word names a kind of shop rather than a purpose. */
  isPlace: boolean;
}

/** Word or phrase → the concepts it stands for, as spelled and stemmed. */
const exactIndex = new Map<string, ConceptHit[]>();
const stemIndex = new Map<string, ConceptHit[]>();
/** Single words worth correcting a typo towards. */
export const LEXICON_WORDS: string[] = [];
const merchantWords = new Set<string>();
const merchantNames = new Set<string>();
let longest = 1;

const stemPhrase = (text: string) => text.split(" ").map(stem).join(" ");

for (const c of CONCEPTS) {
  const extra = DE_HU[c.words[0]];
  const words = [...c.words, ...(extra?.words ?? [])].map(normalizeText);
  const places = [...(c.places ?? []), ...(extra?.places ?? [])].map(normalizeText);
  const merchants = new Map([...c.merchants, ...(extra?.merchants ?? [])].map((m) => [normalizeText(m), m]));
  const concept: IndexedConcept = {
    synonyms: [...new Set([...words, ...places])],
    merchants: Array.from(merchants, ([text, label]) => ({ text, label })),
  };
  const add = (text: string, isPlace: boolean) => {
    for (const [index, key] of [[exactIndex, text], [stemIndex, stemPhrase(text)]] as const) {
      const hits = index.get(key) ?? [];
      if (!hits.some((h) => h.concept === concept)) hits.push({ concept, isPlace });
      index.set(key, hits);
    }
    const size = text.split(" ").length;
    longest = Math.max(longest, size);
    if (size === 1) LEXICON_WORDS.push(text);
  };
  words.forEach((w) => add(w, false));
  places.forEach((w) => add(w, true));
  for (const m of concept.merchants) {
    merchantNames.add(m.text);
    const parts = m.text.split(" ");
    longest = Math.max(longest, parts.length);
    for (const w of parts) merchantWords.add(w);
  }
}

/** Longest phrase in the lexicon, in words. */
export const LONGEST_PHRASE = longest;

/** A shop's name, or part of one, that means nothing else here: "spar", not "bakker". */
export function isOnlyMerchant(text: string): boolean {
  return merchantWords.has(text) && !exactIndex.has(text);
}

/**
 * `text` must already be normalized. As spelled first: "beer" is a drink, and
 * only by its stem also the Hungarian "bér" (wage); "spar" is a shop, and only
 * by its stem also "sparen".
 */
export function conceptsFor(text: string): ConceptHit[] {
  const exact = exactIndex.get(text);
  if (exact) return exact;
  return isOnlyMerchant(text) ? [] : (stemIndex.get(stemPhrase(text)) ?? []);
}

/** Several words that are one thing, a topic ("uit eten") or a shop ("albert heijn"). */
export function isKnownPhrase(text: string): boolean {
  return text.includes(" ") && (merchantNames.has(text) || conceptsFor(text).length > 0);
}

/** A word the lexicon knows, so not one to "correct". */
export function isKnownWord(text: string): boolean {
  return merchantWords.has(text) || conceptsFor(text).length > 0;
}

/**
 * Words that hold a topic word by accident, or name something else with it.
 * They are never read as a compound of it: transport is not a sport.
 */
export const NOT_COMPOUNDS = new Set(
  ("transport transportation transporten esprit trainmore kindergarten sportschool betaalpakket oranjepakket " +
    "autowerk autoriteit automaat automatisch automatische automatic automatically autor").split(" "),
);
