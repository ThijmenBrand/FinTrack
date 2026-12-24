// The German and Hungarian half of the search lexicon: words and shops added
// to the topics in search-lexicon.ts, keyed by the first word of the topic.
// Accents are folded on both sides, so "ruhazat" finds "ruházat".
//
// Left out on purpose, because they mean something else in Dutch or English:
// Rente (pension, not interest), bar (cash), ing (shirt, but also the bank),
// Strand (a Hungarian lido, elsewhere just the beach).

export const DE_HU: Record<string, { words: string[]; places?: string[]; merchants: string[] }> = {
  boodschappen: {
    words: ["Lebensmittel", "Einkauf", "Einkäufe", "élelmiszer", "élelmiszerek", "bevásárlás"],
    places: ["Supermarkt", "szupermarket", "élelmiszerbolt", "közért"],
    merchants: [
      "Penny", "Netto", "Norma", "Tegut", "Globus", "Alnatura", "Denns", "Bio Company", "Edeka", "Rewe", "Kaufland",
      "Marktkauf", "Hit Markt", "Famila", "Nahkauf", "Tesco", "Spar Magyarország", "Interspar", "CBA", "Auchan",
      "Príma", "Reál Élelmiszer", "Coop Szolnok", "Metro", "Kifli.hu", "Príma Pék",
    ],
  },
  brood: {
    words: ["Brot", "Brötchen", "kenyér", "pékáru", "péksütemény"],
    places: ["Bäcker", "Bäckerei", "pék", "pékség"],
    merchants: ["Kamps", "BackWerk", "Ditsch", "Steinecke", "Wiener Feinbäckerei", "Lipóti", "Fornetti", "Jacques Liszt", "Pékség"],
  },
  "uit eten": {
    words: ["Essen", "Essen gehen", "Mittagessen", "Abendessen", "Gastronomie", "étkezés", "ebéd", "vacsora", "vendéglátás"],
    places: ["Gaststätte", "Gasthaus", "Wirtshaus", "Biergarten", "étterem", "vendéglő", "bisztró", "csárda"],
    merchants: ["L'Osteria", "Block House", "Nordsee", "Hans im Glück", "Étterem", "Vendéglő", "Trófea Grill", "Frici Papa"],
  },
  fastfood: {
    words: ["Lieferdienst", "Essenslieferung", "gyorsétterem", "ételrendelés", "házhozszállítás"],
    places: ["Imbiss", "Döner", "Currywurst", "büfé", "gyros"],
    merchants: ["Lieferando", "Wolt", "Foodora", "Foodpanda", "NetPincér", "Pizza Forte", "Pizza Me", "Döner", "Imbiss"],
  },
  koffie: {
    words: ["Kaffee", "kávé"],
    places: ["Kaffeehaus", "kávézó", "kávéház", "cukrászda", "Konditorei"],
    merchants: ["Tchibo", "Einstein Kaffee", "Balzac Coffee", "Cafe Frei", "Gerbeaud", "Cukrászda", "Kávézó"],
  },
  drank: {
    words: ["Getränke", "Wein", "ital", "italok", "sör", "bor", "pálinka"],
    places: ["Kneipe", "Getränkemarkt", "kocsma", "söröző", "borozó", "italbolt", "romkocsma"],
    merchants: ["Getränke Hoffmann", "Trinkgut", "Dursty", "Bortársaság", "Szimpla Kert", "Söröző"],
  },
  kleding: {
    words: ["Kleidung", "Bekleidung", "Klamotten", "Mode", "ruha", "ruhák", "ruházat", "divat"],
    places: ["Bekleidungsgeschäft", "Modegeschäft", "ruhabolt", "ruházati bolt"],
    merchants: ["Peek & Cloppenburg", "Breuninger", "KiK", "Takko", "NKD", "New Yorker", "Ernsting's Family", "s.Oliver", "Orsay", "Reserved", "Pepco", "Sinsay", "CCC", "Answear", "Galeria Kaufhof"],
  },
  schoenen: {
    words: ["Schuhe", "cipő", "cipők"],
    places: ["Schuhgeschäft", "cipőbolt"],
    merchants: ["Deichmann", "Reno Schuhe", "Görtz", "Humanic", "CCC", "ecipo.hu", "Office Shoes"],
  },
  tuin: {
    words: ["Garten", "Pflanzen", "Blumen", "kert", "növény", "növények", "virág", "virágok"],
    places: ["Gartencenter", "Gärtnerei", "Blumenladen", "kertészet", "kertcentrum", "virágbolt"],
    merchants: ["Dehner", "Pflanzen-Kölle", "Blume 2000", "Raiffeisen Markt", "Gartencenter", "Oázis Kertészet", "Kertészet", "Virágbolt", "Megyeri Kertészet"],
  },
  klussen: {
    words: ["Renovierung", "Werkzeug", "Heimwerken", "felújítás", "szerszám", "festék", "barkács", "barkácsolás"],
    places: ["Baumarkt", "barkácsbolt", "barkácsáruház", "építőanyag"],
    merchants: ["OBI", "Toom", "Hagebau", "Hagebaumarkt", "Hellweg", "Globus Baumarkt", "Hornbach", "Bauhaus", "Praktiker", "Leroy Merlin"],
  },
  meubels: {
    words: ["Möbel", "Einrichtung", "bútor", "bútorok", "lakberendezés"],
    places: ["Möbelhaus", "bútorbolt", "bútoráruház"],
    merchants: ["XXXLutz", "Höffner", "Poco", "Roller", "Möbel Boss", "Segmüller", "Mömax", "Möbelix", "Home24", "Rs Bútor"],
  },
  elektronica: {
    words: ["Elektronik", "Haushaltsgeräte", "elektronika", "műszaki", "számítógép", "háztartási gép"],
    places: ["Elektronikmarkt", "műszaki bolt"],
    merchants: ["Saturn", "Conrad", "Euronics", "Cyberport", "Notebooksbilliger", "Alza", "Euronics", "Extreme Digital", "eMAG", "iPon"],
  },
  shoppen: {
    words: ["Einkaufen", "Bestellung", "vásárlás", "rendelés"],
    places: ["Kaufhaus", "Einkaufszentrum", "áruház", "bevásárlóközpont", "webáruház"],
    merchants: ["Otto.de", "Galeria", "Woolworth", "Tedi", "Kleinanzeigen", "Mäc-Geiz", "eMAG", "Árukereső", "Vatera", "Jófogás", "Pepco", "Alza"],
  },
  boeken: {
    words: ["Buch", "Bücher", "könyv", "könyvek"],
    places: ["Buchhandlung", "könyvesbolt", "könyváruház"],
    merchants: ["Thalia", "Hugendubel", "Dussmann", "Weltbild", "Libri", "Líra Könyv", "Bookline", "Alexandra Könyv"],
  },
  speelgoed: {
    words: ["Spielzeug", "játék", "játékok"],
    places: ["Spielwarengeschäft", "játékbolt"],
    merchants: ["Smyths", "Müller Spielwaren", "Rofu", "REGIO Játék", "Játéksziget", "JátékNet"],
  },
  kinderen: {
    words: ["Kinder", "gyerek", "gyerekek", "gyermek", "baba"],
    places: ["Kita", "Kindergarten", "Kinderbetreuung", "óvoda", "bölcsőde"],
    merchants: ["BabyOne", "Kindergarten", "Kindertagesstätte", "Brendon", "Óvoda", "Bölcsőde"],
  },
  huisdier: {
    words: ["Haustier", "Haustiere", "Tierbedarf", "Hund", "Katze", "háziállat", "kutya", "macska", "állateledel"],
    places: ["Tierarzt", "Tierhandlung", "állatorvos", "állatkereskedés"],
    merchants: ["Fressnapf", "Futterhaus", "Tierarztpraxis", "Zooroyal", "Állatorvos", "Állatpatika"],
  },
  drogisterij: {
    words: ["Kosmetik", "Körperpflege", "kozmetika", "szépségápolás", "illatszer"],
    places: ["Drogerie", "drogéria", "illatszerbolt"],
    merchants: ["dm", "dm-drogerie", "Rossmann", "Müller", "Mueller", "Budni", "Flaconi", "Notino", "Douglas", "Bijó"],
  },
  haar: {
    words: ["Haarschnitt", "Haare", "hajvágás", "haj"],
    places: ["Friseur", "Frisör", "Barbier", "fodrász", "fodrászat", "borbély"],
    merchants: ["Friseur", "Frisör", "Klier", "Haarstudio", "Fodrászat", "Barber Shop"],
  },
  gezondheid: {
    words: ["Gesundheit", "Medikamente", "medizinisch", "egészség", "egészségügy", "gyógyszer", "gyógyszerek"],
    places: ["Apotheke", "Arzt", "Hausarzt", "Zahnarzt", "Krankenhaus", "Optiker", "gyógyszertár", "patika", "orvos", "fogorvos", "fogászat", "kórház", "rendelő", "optika"],
    merchants: ["Apotheke", "DocMorris", "Shop Apotheke", "Fielmann", "Apollo Optik", "Zahnarzt", "Arztpraxis", "Klinikum", "Charité", "Gyógyszertár", "Patika", "BENU Gyógyszertár", "Medicover", "Dr. Rose", "Ofotért", "Fogászat"],
  },
  verzekering: {
    words: ["Versicherung", "Krankenversicherung", "Haftpflicht", "Krankenkasse", "biztosítás", "egészségbiztosítás", "kötelező biztosítás"],
    places: ["Versicherer", "biztosító"],
    merchants: ["HUK-Coburg", "HUK24", "ERGO", "AOK", "Barmer", "Techniker Krankenkasse", "DAK", "Debeka", "Signal Iduna", "R+V", "Generali", "Groupama", "Uniqa", "K&H Biztosító", "Magyar Posta Biztosító", "Köbe", "Allianz Hungária", "Biztosító"],
  },
  sport: {
    words: ["Schwimmen", "sportolás", "edzés", "edzőbérlet"],
    places: ["Fitnessstudio", "Schwimmbad", "Hallenbad", "edzőterem", "konditerem", "uszoda", "fürdő"],
    merchants: ["McFit", "FitX", "John Reed", "Clever Fit", "FitOne", "SportScheck", "Karstadt Sports", "Hervis", "Life1", "Cutler Fitness", "All You Can Move", "Széchenyi", "Uszoda"],
  },
  benzine: {
    words: ["Benzin", "Kraftstoff", "Sprit", "Tanken", "üzemanyag", "gázolaj", "tankolás", "töltés"],
    places: ["Tankstelle", "Ladesäule", "benzinkút", "töltőállomás", "elektromos töltő"],
    merchants: ["Aral", "Jet Tankstelle", "HEM", "Star Tankstelle", "Agip", "Eni", "OMV", "EnBW", "MOL", "MOL Töltőállomás", "MOL Plugee", "Orlen", "Lukoil", "Mobiliti"],
  },
  parkeren: {
    words: ["Parken", "Parkgebühr", "parkolás", "parkolási díj"],
    places: ["Parkhaus", "Tiefgarage", "parkoló", "parkolóház", "mélygarázs"],
    merchants: ["Parkhaus", "Contipark", "Goldbeck Parking", "PayByPhone", "Parkster", "Handyparken", "Nemzeti Mobilfizetési", "Parkl", "Simple Parkolás", "Budapesti Parkolás"],
  },
  auto: {
    words: ["Fahrzeug", "Kfz", "Maut", "Vignette", "autó", "kocsi", "autópálya", "matrica", "autópálya matrica", "útdíj"],
    places: ["Werkstatt", "Autowerkstatt", "Waschanlage", "autószerviz", "autómosó", "gumis"],
    merchants: ["ADAC", "ATU", "A.T.U", "TÜV", "Dekra", "Vergölst", "Bosch Car Service", "Kfz-Zulassung", "ASFINAG", "NÚSZ", "Magyar Autóklub", "Autópálya Matrica", "Mr. Wash", "MOL Limo", "GreenGo", "Share Now", "Miles Mobility"],
  },
  trein: {
    words: ["Zug", "Bahn", "Öffentlicher Verkehr", "ÖPNV", "Fahrkarte", "vonat", "busz", "villamos", "tömegközlekedés", "bérlet", "vonatjegy"],
    places: ["Bahnhof", "pályaudvar", "vasútállomás"],
    merchants: ["Deutsche Bahn", "DB Vertrieb", "DB Fernverkehr", "BVG", "S-Bahn", "MVG", "MVV", "HVV", "VRR", "RMV", "KVB", "Rheinbahn", "ÖBB", "Westbahn", "MÁV", "MÁV-START", "BKK", "BudapestGO", "Volánbusz", "Volán", "GYSEV", "RegioJet", "Flixbus"],
  },
  fiets: {
    words: ["Fahrrad", "Fahrräder", "Rad", "kerékpár", "bicikli", "bringa"],
    places: ["Fahrradladen", "kerékpárbolt", "kerékpárszerviz"],
    merchants: ["Nextbike", "Call a Bike", "Fahrrad XXL", "Rose Bikes", "Canyon", "MOL Bubi", "Bubi", "Kerékpár"],
  },
  taxi: { words: ["Taxifahrt", "taxis"], merchants: ["Főtaxi", "Bolt.eu", "Lime", "Tier Mobility", "City Taxi", "Budapest Taxi", "Voi"] },
  vakantie: {
    words: ["Urlaub", "Reise", "Ferien", "Unterkunft", "nyaralás", "utazás", "szabadság", "szállás", "üdülés"],
    places: ["Ferienwohnung", "Reisebüro", "Jugendherberge", "szálloda", "panzió", "kemping", "vendégház", "utazási iroda"],
    merchants: ["Check24", "HRS", "Motel One", "A&O Hostel", "Alltours", "FTI", "DER Touristik", "Lidl Reisen", "Szallas.hu", "Szállás.hu", "Szálloda", "Danubius", "Accent Hotels", "Hunguest", "IBUSZ", "Panzió"],
  },
  vlucht: {
    words: ["Flug", "Flüge", "Flugticket", "repülő", "repülőjegy", "repülés"],
    places: ["Flughafen", "Fluggesellschaft", "repülőtér", "légitársaság"],
    merchants: ["Condor", "Germanwings", "Sun Express", "Flughafen", "Budapest Airport", "Austrian Airlines", "Wizzair"],
  },
  huur: {
    words: ["Miete", "Hypothek", "Nebenkosten", "Kaution", "Wohnen", "lakbér", "albérlet", "bérleti díj", "közös költség", "lakáshitel", "lakhatás", "kaució"],
    places: ["Vermieter", "Hausverwaltung", "főbérlő", "társasház"],
    merchants: ["Vonovia", "Deutsche Wohnen", "Hausverwaltung", "LEG Immobilien", "SAGA", "Degewo", "Gewobag", "Társasház", "Közös Képviselet"],
  },
  energie: {
    words: ["Strom", "Wasser", "Heizung", "Fernwärme", "áram", "villany", "gáz", "víz", "fűtés", "távhő", "rezsi", "közüzem", "közműdíj"],
    places: ["Stadtwerke", "Stromanbieter", "vízművek", "áramszolgáltató"],
    merchants: ["E.ON", "RWE", "EnBW", "EWE", "Stadtwerke", "Yello", "LichtBlick", "Naturstrom", "Berliner Wasserbetriebe", "MVM", "MVM Next", "ELMŰ", "ÉMÁSZ", "Fővárosi Vízművek", "FŐTÁV", "Főgáz", "Tigáz", "MOHU", "FKF", "Díjbeszedő", "Díjnet"],
  },
  internet: {
    words: ["Telefon", "Handy", "Mobilfunk", "Handyvertrag", "mobiltelefon", "telefonszámla", "mobilinternet"],
    places: ["Mobilfunkanbieter", "távközlés"],
    merchants: ["Telekom", "Deutsche Telekom", "Magyar Telekom", "O2", "1&1", "Congstar", "Aldi Talk", "Freenet", "Klarmobil", "Unitymedia", "Yettel", "Telenor", "One Magyarország", "Digi", "Vodafone Magyarország", "Invitel"],
  },
  abonnement: {
    words: ["Abo", "Abos", "Abonnement", "Mitgliedschaft", "Rundfunkbeitrag", "előfizetés", "előfizetések", "tagság"],
    merchants: ["Sky Deutschland", "WOW TV", "RTL+", "Joyn", "DAZN", "Rundfunk ARD", "Beitragsservice", "Waipu", "Zattoo", "RTL Most", "Telex.hu", "444.hu", "HVG"],
  },
  games: { words: ["Spiele", "Videospiele", "videojáték"], merchants: ["GameStop", "Konzolvilág", "Ubisoft"] },
  uitje: {
    words: ["Ausflug", "Freizeit", "Unterhaltung", "Konzert", "szórakozás", "szabadidő", "kikapcsolódás", "koncert", "fesztivál", "kirándulás", "mozijegy"],
    places: ["Kino", "Freizeitpark", "Tierpark", "mozi", "színház", "múzeum", "állatkert", "vidámpark"],
    merchants: ["Cinemaxx", "UCI Kinowelt", "Cinestar", "Cineplex", "Cinema City", "Phantasialand", "Europa-Park", "Tierpark", "Eventim", "Jegymester", "Jegy.hu", "Tixa", "Sziget", "Állatkert", "Múzeum", "Művészetek Palotája"],
  },
  cadeau: { words: ["Geschenk", "Geschenke", "ajándék", "ajándékok"], merchants: ["Fleurop", "mydays", "Jochen Schweizer", "Ajándék", "Élménypláza"] },
  donatie: {
    words: ["Spende", "Spenden", "adomány", "adományok", "jótékonyság"],
    places: ["alapítvány"],
    merchants: ["Aktion Mensch", "Ärzte ohne Grenzen", "Brot für die Welt", "DRK", "Caritas", "Betterplace", "Magyar Vöröskereszt", "Máltai Szeretetszolgálat", "Alapítvány", "Adjukössze"],
  },
  belasting: {
    words: ["Steuer", "Steuern", "Einkommensteuer", "Kfz-Steuer", "adó", "adók", "illeték", "személyi jövedelemadó"],
    places: ["Finanzamt", "adóhivatal", "önkormányzat", "Stadtverwaltung"],
    merchants: ["Finanzamt", "Bundeszentralamt", "Bundeskasse", "Hauptzollamt", "ELSTER", "Stadtkasse", "NAV", "Nemzeti Adó", "Önkormányzat", "Magyar Államkincstár"],
  },
  boete: { words: ["Bußgeld", "Strafzettel", "Knöllchen", "bírság", "büntetés", "pótdíj"], merchants: ["Bußgeldstelle", "Ordnungsamt", "Bírság", "Pótdíj"] },
  school: {
    words: ["Schule", "Studium", "Kurs", "Ausbildung", "Semesterbeitrag", "iskola", "tanulás", "oktatás", "tanfolyam", "tandíj"],
    places: ["Universität", "Hochschule", "Volkshochschule", "egyetem", "főiskola", "nyelviskola"],
    merchants: ["Universität", "Hochschule", "Studierendenwerk", "Studentenwerk", "Volkshochschule", "VHS", "Egyetem", "ELTE", "Diákhitel"],
  },
  salaris: {
    words: ["Gehalt", "Lohn", "Einkommen", "fizetés", "bér", "munkabér", "jövedelem"],
    places: ["Arbeitgeber", "munkáltató"],
    merchants: ["Gehalt", "Lohn", "Munkabér", "Fizetés"],
  },
  sparen: { words: ["Ersparnisse", "Sparkonto", "Tagesgeld", "megtakarítás", "megtakarítások", "megtakarítási számla"], merchants: ["Tagesgeldkonto", "Sparkonto", "Megtakarítási Számla"] },
  beleggen: {
    words: ["Geldanlage", "Investition", "Aktien", "Wertpapiere", "befektetés", "befektetések", "részvény", "részvények", "állampapír"],
    merchants: ["Scalable Capital", "Comdirect", "Consorsbank", "Smartbroker", "Lightyear", "WebKincstár", "Random Capital", "Erste Befektetési"],
  },
  bankkosten: {
    words: ["Bankgebühren", "Kontoführung", "Kontoführungsgebühr", "Zinsen", "bankköltség", "számlavezetési díj", "kamat", "tranzakciós díj"],
    merchants: ["Kontoführungsentgelt", "Kontoführung", "Entgeltabschluss", "Abrechnung Entgelte", "Számlavezetési Díj", "Tranzakciós Illeték", "Kártyadíj"],
  },
  contant: {
    words: ["Bargeld", "Bargeldauszahlung", "Abhebung", "készpénz", "készpénzfelvétel"],
    places: ["Geldautomat", "Bankautomat", "bankautomata"],
    merchants: ["Geldautomat", "Bargeldauszahlung", "Euronet", "Készpénzfelvétel", "ATM Készpénz", "IC Cash"],
  },
  pakket: {
    words: ["Paket", "Versand", "Porto", "Briefmarken", "csomag", "szállítás", "bélyeg", "posta"],
    places: ["Postamt", "Packstation", "postahivatal", "csomagautomata"],
    merchants: ["Deutsche Post", "Hermes", "Magyar Posta", "Foxpost", "Packeta", "MPL", "Express One", "Sameday"],
  },
  vervoer: {
    words: ["Verkehr", "Transport", "Mobilität", "közlekedés", "utazási költség"],
    merchants: ["Deutsche Bahn", "BVG", "MVG", "HVV", "Aral", "OMV", "MOL", "MÁV", "BKK", "BudapestGO", "Volánbusz", "Főtaxi"],
  },
};
