// ==UserScript==
// @name         Travian auto-builder v3 (daugiakaimis, rolės)
// @namespace    local.travian.autobuilder.v2
// @version      23.36
// @updateURL    https://raw.githubusercontent.com/llauriis/travian-skriptas/main/travian-auto-builder-v3.user.js
// @downloadURL  https://raw.githubusercontent.com/llauriis/travian-skriptas/main/travian-auto-builder-v3.user.js
// @description  Kelia kaimus pagal rolę (resursų startas, sostinė, puolimo, resursų kaimai). Romėnams – lygiagrečiai laukas + pastatas. Renka užduočių atlygius, perkelia hero resursus, siunčia hero į nuotykius.
// @match        *://*.travian.com/dorf1.php*
// @match        *://*.travian.com/resources*
// @match        *://*.travian.com/slot*
// @match        *://*.travian.com/village*
// @match        *://*.travian.com/build.php*
// @match        *://*.travian.com/hero/*
// @match        *://*.travian.com/tasks*
// @match        *://*.travian.com/dorf2.php*
// @match        *://*.travian.com/statistics*
// @match        *://*.travian.com/report*
// @match        *://*.travian.com/karte.php*
// @match        *://*.travian.com/alliance/*
// @match        *://lobby.legends.travian.com/*
// @match        *://*.travian.com/*
// @exclude      *://www.travian.com/*
// @exclude      *://support.travian.com/*
// @exclude      *://forum.travian.com/*
// @exclude      *://blog.travian.com/*
// @updateURL    https://raw.githubusercontent.com/llauriis/travian-skriptas/main/travian-auto-builder-v3.user.js
// @downloadURL  https://raw.githubusercontent.com/llauriis/travian-skriptas/main/travian-auto-builder-v3.user.js
// @noframes
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_listValues
// @grant        GM_deleteValue
// @grant        GM_xmlhttpRequest
// @connect      firebasedatabase.app
// @connect      firebaseio.com
// ==/UserScript==

// v22.71: KIEKVIENO SERVERIO DUOMENYS ATSKIRAI. Visi skripto įrašai saugomi su serverio priešdėliu („ts50.x5.international.travian.com::raktas“), todėl
// keli serveriai gali veikti toje pačioje naršyklėje (skirtinguose skirtukuose) ir vienas kito duomenų nebetrina. Lobby puslapis naudoja paskutinio
// atidaryto serverio duomenis. Pirmą kartą paleidus – senieji (be priešdėlio) įrašai perkeliami to serverio, kuriam jie priklausė, vardu.
(function () {
  const RAW = { get: GM_getValue, set: GM_setValue, del: GM_deleteValue, list: GM_listValues };
  const NS_SEP = '::', host = location.hostname, lobbyHost = /^lobby\./.test(host);
  if (!lobbyHost) { try { RAW.set('__lastWorld', host); } catch (e) {} }
  const W = lobbyHost ? (RAW.get('__lastWorld', '') || 'lobby') : host, P = W + NS_SEP;
  try {
    if (!RAW.get('__nsMigrated', false)) {
      const oldW = RAW.get('world', '');
      if (oldW) for (const k of RAW.list()) { if (k.startsWith('__') || k.includes(NS_SEP)) continue; RAW.set(oldW + NS_SEP + k, RAW.get(k)); RAW.del(k); }
      RAW.set('__nsMigrated', true);
    }
  } catch (e) { console.warn('[auto-builder] duomenų perkėlimas nepavyko', e); }
  const NS = {
    get: (k, d) => RAW.get(P + k, d),
    set: (k, v) => RAW.set(P + k, v),
    del: k => RAW.del(P + k),
    list: () => RAW.list().filter(k => k.startsWith(P)).map(k => k.slice(P.length)),
  };
(function (GM_getValue, GM_setValue, GM_deleteValue, GM_listValues) {
  'use strict';
  // v21.80: nauja „statyti naują pastatą“ nuoroda /slot?id=..&category=.. = build.php
  // v21.79: po 2026-11-18 žaidimo atnaujinimo Travian rodo /resources (= dorf1.php) ir /village (= dorf2.php) – skriptas viską palygina pagal senuosius adresus
  const PATHN = p => String(p).replace(/^\/resources(?=[?#]|$)/, '/dorf1.php').replace(/^\/village(?=[?#]|$)/, '/dorf2.php').replace(/^\/(slot|building)(?=[?#]|$)/, '/build.php').replace(/^\/map(?=[?#]|$)/, '/karte.php');
  // /building?tt=1&id=16 (naujas) = build.php?gid=16&tt=1 (senas): pastato tipo parametras id -> gid
  const SEARCHN = (path, search) => String(path) === '/building' ? String(search).replace(/([?&])id=/, '$1gid=') : String(search);
  const LOCS = () => SEARCHN(location.pathname, location.search);

  // ===== NUSTATYMAI =====
  const ROMAN = true;               // romėnai: laukas + pastatas vienu metu
  // Žmogiškas ritmas: darbo sesija → pertrauka (kartais ilgesnė); reakcijos laikas nevienodas (žr. humanDelay)
  // Anksčiau: 70–130 min. darbo ir tik 5–12 min. pertraukos (~91 % laiko skriptas „budėjo“) – tai ir atrodė kaip robotas.
  // Dabar žaidėjas „užsuka“ trumpomis sesijomis ir dingsta: vidutiniškai ~55–60 % dienos laiko aktyvus, likusį – tyla (puslapis nieko nedaro, pelė nejuda)
  const WORK = [25, 55];             // darbo sesijos trukmė, min.
  const BREAK = [6, 18];            // trumpa pertrauka, min. (v22.62: −40 %, buvo 10–30)
  const PREBREAK_MIN = 30;          // v22.61: prieš pertrauką – statybų eilių užpildymo ratas per visus kaimus, ne ilgiau nei tiek min.
  const LONG_BREAK_CHANCE = 0.15;   // tikimybė, kad pertrauka bus ilga
  const LONG_BREAK = [24, 60];      // ilga pertrauka, min. (v22.62: −40 %, buvo 40–100)
  const BREAK_GUARD = [12, 22];     // per pertrauką kas tiek min. „žvilgteliu“ į dorf1 (ar neartėja puolimas); null – pertrauka visiškai tyli (gynyba tuomet laukia pertraukos pabaigos!). Naktį žvilgsnių nėra
  const ROUND_IDLE = 8;              // jei buvai dingęs ilgiau nei tiek min., prisėdęs apeini VISUS kaimus iš eilės
  // v21.95: GREITAS STATYBŲ APEIGA – kol vyksta kaimų ratas (po pertraukos apeinami VISI kaimai), kiekviename kaime daroma tik statyba (+ perpildymo/grūdų skubūs darbai);
  // visi šalutiniai darbai (ataskaitos, žemėlapis, herojus, reidai, klajojimas…) atidedami, kol ratas baigsis – kaip žmogus: pirma greitai sutvarko visus kaimus, paskui žiūrinėja.
  const FAST_ROUND = true;
  const WANDER = true;              // kartais trumpam užsukti į kitą puslapį (centras, statistika, ataskaitos)
  const RETRY = [35, 80];           // kai trūksta resursų – tikrinti po ~35–80 s (x5: gamyba greita; anksčiau 75–150 s statybos vėluodavo)
  const VILLAGE_GAP = [4, 12];      // pauzė prieš persijungiant į kitą kaimą, sek. (v23.03: perpus)
  // Nakties pauzė: kiekvieną dieną kitas pradžios (~1:00–3:30) ir pabaigos (~6:00–8:30) laikas
  const RUSH_HOURS = 5;             // mygtukas „START 5 val.“: tiek valandų be nakties pauzės ir be pertraukų
  const MANUAL_AWAKE_H = [3, 5];
  const SHORT_NIGHT_H = 2;          // paspaudus START – nakties pauzė tik tiek valandų    // įjungus skriptą ranka, tiek valandų nakties pauzė netaikoma (sesija prasideda iškart)
  const NIGHT_STORE_H = 7.5;        // sandėlis turi tilpti tiek valandų gamybos (ilgiausia nakties pauzė + rytinis laukimas)
  const NIGHT_PAUSE = true;
  const NIGHT_FROM = [0.5, 1.5];    // nakties pauzė prasideda tarp 00:30 ir 01:30 (penktadienį–šeštadienį dar + WEEKEND_SHIFT)
  const NIGHT_LEN = [6, 7];         // pauzės trukmė val. (pabaiga ~06:30–08:30; savaitgalį kiek vėliau)
  const WEEKEND_SHIFT = [0.3, 0.8]; // penktadienį–šeštadienį pauzė pradedama ir baigiama tiek val. vėliau
  const HARD_NIGHT = [2.5, 6.5];    // KIETA naktis (val.): 02:30–06:30 skriptas NIEKADA nieko nedaro – jos nepanaikina nei „START“, nei skripto įjungimas mygtuku
  const NIGHT_WAKE = false;         // nakties pauzės viduryje – vienas trumpas „atsikėlimas“ (statybos + reidai). IŠJUNGTA: nakties pauzė = nieko nedaroma
  const NIGHT_WAKE_MIN = [25, 35];
  // v22.11: NAKTIES KARIAI (jungiklis meniu „Kariai ir reidai“): kai kurias naktis (1–2 taip, 1–2 ne) skriptas trumpai „atsikelia“ ne kietos nakties metu
  // ir HAMMER bei OFF kaimuose VISUS resursus išleidžia kariams (kiek leidžia gaminti). Kiti kaimai ir kiti darbai naktį neliečiami.
  const nightArmyOn = () => GM_getValue('nightArmy', '') === '1';
  // v22.26: AVARINIS REŽIMAS (24 val.): jokių statybų, nuotykių, užduočių, turgaus, tyrimų – tik puolimų stebėjimas (išvedimas, gynėjai), reidai,
  //         kariai KIEKVIENAME kaime kas 10–30 min. iš visų resursų ir likučio siuntimas į HAMMER (tos žaliavos, kurios HAMMER sandėlyje dar ne pilnos)
  const emergOn = () => (GM_getValue('emergUntil', 0) || 0) > Date.now();
  // v22.33: PASTATYTAS DEF kaimas (laukai + pastatai iki plano ribų) gamina gynėjus (legionierius) iki DEF_ARMY_GOAL – namie + išsiųsti pastiprinimu + grįžtantys + eilėje
  //         (legionieriai ir pretorionai kartu). Kol tikslas nepasiektas, perteklius į HAMMER nesiunčiamas (drainChore) – resursai eina kariams.
  //         Grūdų balansas po treniravimo turi likti ≥ DEF_ARMY_CROP_MIN/val.; jei nebeleidžia – gamyba stabdoma 1 val., perteklius vėl keliauja į HAMMER
  // v22.37: DEF_ARMY_GOAL = 0 – BE RIBOS: pastatytas DEF kaimas gamina legionierius NUOLAT (kol leidžia grūdų balansas); į HAMMER siunčiamas tik LIKUTIS,
  //         kurio legionieriams nebeužtenka poroje (pvz. liko 0/3000/7000/3000 – medienos nėra, tad molis/geležis/grūdai keliauja į HAMMER). Kalvėje legionieriai – iki DEF_SMITH_T1
  const DEF_SMITH_T1 = 10;
  // v22.38: KAREIVINIŲ EILĖ. DEF (fermų) kaimuose eilė ribojama iki TRAIN_Q_MAX_H val. (ilgesnė – resursai „užšąla“ eilėje, kariai atsiranda po 2 parų;
  //         kas netelpa – keliauja į HAMMER). Jei eilė ilgesnė nei BARRACKS_Q_H val. – Kareivinės keliamos pirmiausia (iki rolės ribos)
  const TRAIN_Q_MAX_H = 3, BARRACKS_Q_H = 4;
  const BUILT_KEEP = 0, BUILT_HAMMER_FIRST = 0.40, BUILT_TRAIN_MAX = 3000, BUILT_Q_MAX_H = 72;   // v23.25/27: pastatytas kaimas – resursų nepalieka (0 %), viskas – kariai; likutis po karių – HAMMER
  const DEF_ARMY_GOAL = 0, DEF_ARMY_UNIT = 't1', DEF_ARMY_EVERY = [10, 20], DEF_ARMY_SHARE = 0.9, DEF_ARMY_BATCH = 500, DEF_ARMY_CROP_MIN = 100;
  const EMERG_HOURS = 24, EMERG_TRAIN_EVERY = [10, 30], EMERG_HAMMER_FILL = 0.95, EMERG_KEEP = 0.05;
  const NIGHT_ARMY_ROLES = ['HAMMER', 'RESOURCE_START'], NIGHT_ARMY_REPEAT = 4, NIGHT_ARMY_MAX = 5000;  // ilgiausias atsikėlimo langas (min.); baigiama anksčiau, kai viskas padaryta         // ~6 val. nakties pauzė (įjungus START mygtuką – nėra)
  const STORAGE_LIMIT = 0.9;        // sandėlis/svirnas >90 % pilnas – kelti jį be eilės
  const MAX_STORAGE_LEVEL = 20;
  const FAIL_LIMIT = 4;             // tiek kartų iš eilės žingsnis be jokio mygtuko → laikinai praleidžiamas
  const SKIP_HOURS = 6;

  // Kaimų rolės pagal įkūrimo eilę (mažiausias kaimo ID = pirmas kaimas).
  // 1: RESOURCE_START (resursinis, maitina 2 ir 3), 2: CAPITAL (15c/9c, Palace), 3: OFF (puolimo, ne sostinė), 4+: RESOURCE
  // 1 kaimas – karinis (ne sostinė, todėl tilps Great Barracks/Stable) + ekonomikos startas; 2 – sostinė (15c/9c); toliau – resursiniai
  // TAVO IMPERIJOS SCHEMA: 1 kaimas – OFF (plėšimo, EI), 2 – HAMMER (didžioji armija, Imperionai; sostinė 15c/9c),
  // 3, 4, 5… – RESURSINIAI (resursai keliauja į 1 ir 2, kultūros taškai; grūdus HAMMER'ui siunčia, kad jam užtektų 8 val.)
  const ROLE_ORDER = ['RESOURCE_START', 'HAMMER', 'RESOURCE'];
  const MILITARY_ROLES = ['RESOURCE_START', 'HAMMER'];   // čia: plėšimai, oazės, žvalgai (abiejuose – kas turi EI, tas plėšia)
  const EI_TRAIN_ROLES = ['HAMMER'];                     // EI gaminami TIK čia (1 kaime – sustabdyta nuo 2026-11-03)
  const HAMMER_CAPITAL = true;      // HAMMER kaime Rūmai (sostinė): grūdų laukai virš 10, Rūmai 10 → 3 kaimas, Rūmai 15 → dar vienas
  const hmOver10 = () => { try { return GM_getValue('hmOver10', '') === '1'; } catch (e) { return false; } };   // v21.98: HAMMER kaime laukai virš 10 – tik jei įjungta meniu (numatyta: NE)
  const HAMMER_FIELD_MAX = 8;       // HAMMER kaime mediena / molis / geležis keliami ne aukščiau (grūdai – pagal grūdų santykį)
  const HAMMER_CROP_RATIO = 0.25;   // HAMMER kaime grūdų gamyba palaikoma ~25 % kitų žaliavų vidurkio
  const HAMMER_TRAIN = true;        // numatytas HAMMER kaimo režimas: true – AUTO (EI kaip 1 kaime; keičiama mygtuku „Kariai“)
  const HAMMER_LEG_RATIO = 1.5;     // HAMMER kaime AUTO režime legionierių gaminama 50 % daugiau nei EI (vienetų skaičiumi; 0 – legionierių negaminti)
  const HAMMER_SHARE = 0.30;        // HAMMER kaime vienu kartu Imperionams – iki tokios atsargų dalies
  const HAMMER_MAX_BATCH = 60;
  // (v21.60: fermose (RESOURCE) Pretorijonų nebetyrinėjam ir negaminam – gynybai naudojami legionieriai)
  // FERMŲ GRŪDAI (v21.60): grūdų laukai fermose keliami TIK pagal poreikį (žr. resCropWhy) – iki RES_CROP_MAX
  const RES_CROP_MAX = 10;          // fermose grūdų laukai ne aukščiau
  const CROP_EMPIRE_MARGIN = 20;    // visų kaimų grūdų balansas (suma, /val.) mažesnis už tiek → fermos kelia grūdų laukus
  const CROP_HAMMER_H = 8;          // HAMMER kaime grūdų turi užtekti ≥ tiek valandų jo valgymui (neigiamas balansas × valandos)
  const CROP_FEED_KEEP = 0.35;      // grūdus HAMMER siunčiantis kaimas palieka ≥ 35 % klėties
  const CROP_FEED_MIN = 300, CROP_FEED_EVERY = [12, 25], CROP_DATA_MAX_MIN = 180;   // min. siuntinys; kas kiek min.; kaimo duomenų amžius
  const CROP_WAIT_H = 0.33;         // plano pastatui trūksta grūdų ir jų prigamins ne greičiau kaip per tiek val. → keliam grūdų lauką
  // Pakeisti ranka pagal kaimo ID (data-did), pvz. { '24368': 'RESOURCE_START', '24999': 'OFF' }
  const ROLE_OVERRIDE = {};

  // Užduotys ir hero
  const COLLECT_TASKS = true;
  const TASK_EVERY = [15, 25];      // min.
  const HERO_RESOURCES = true;
  const HERO_RES_EVERY = [20, 30];  // min.
  const HERO_RES_BELOW = 0.6;       // perkelti, jei kuri žaliava < 60 % talpos
  const HERO_ADVENTURES = true;
  const ADV_EVERY = [15, 25];       // min. tarp nuotykių tikrinimų
  const HERO_MIN_HEALTH = 20;       // į NUOTYKĮ nesiųsti, jei sveikata žemesnė (%) – hero ant jėgos, sunkus nuotykis kainuoja ~5 %
  // Hero taškai ir gamybos tipas
  const HERO_POINTS = true;         // automatiškai skirstyti nepanaudotus hero taškus
  const HERO_STR_MIN = 3;           // visada laikyti bent tiek taškų į strength
  const HERO_STR_EVERY = 8;         // kas kelintas bendras taškas – į strength (likę į resursus)
  const HERO_LOSS_MAX = 10;         // jei nuotykio sveikatos nuostolis didesnis (%), kitas taškas – į strength
  const HERO_AUTO_RES = true;       // automatiškai perjungti hero gamybos tipą į trūkstamiausią žaliavą (galima išjungti mygtuku puslapyje)
  const HERO_RES_SCARCE = 0.5;      // žaliava laikoma trūkstama, jei užpildo < 50 % talpos ir aiškiai atsilieka nuo kitų
  const HERO_RES_SWITCH_H = 2;      // gamybos tipą keisti ne dažniau kaip kas tiek val.
  const HERO_ATTR_EVERY = [40, 70]; // kas kiek min. peržiūrėti hero atributus
  // ===== HEROJUS: KOVA IR OAZĖS =====
  const HERO_FIGHT = true;          // true = visi nauji hero taškai į strength (kovos kelias); false = senoji taisyklė (resursai)
  // Oazių režimas jungiamas mygtuku puslapyje: IŠJUNGTOS → BANDYMAS (tik parašo, kur siųstų) → ĮJUNGTOS (siunčia)
  const OASIS_EVERY = [3, 7];
  const LANE_SPLIT = 0.60;            // sandėlis ≥60 % – pirmenybė pastatams mieste, mažiau – laukams        // kas kiek min. ieškoti oazės (kai herojus namie)
  const OASIS_FIRST = false;        // false: pirma nuotykiai (kol yra), paskui oazės; true: pirma oazės, nuotykis – tik jei tinkamos oazės nėra
  const ALTERNATE = true;           // nuotykis → oazė → nuotykis → oazė ... kol baigiasi nuotykiai, paskui tik oazės (jei vieno iš jų nėra – imamas kitas)
  // KARŽYGYS: ADV_EVERY_OASIS puolimai (oazės / plėšimai su herojumi) → nuotykis (jei yra) → vėl puolimai. Nuotykių nėra – tik puolimai
  const ADV_EVERY_OASIS = 2;
  function advDue() {
    if (!ALTERNATE || !hc().adv) return false;
    if ((GM_getValue('oasisSinceAdv', 0) || 0) < ADV_EVERY_OASIS) return false;
    if (Date.now() < (GM_getValue('advNoneUntil', 0) || 0) && !advBadge()) return false;   // neseniai tikrinta – nuotykių nebuvo
    if ((GM_getValue('heroHealth', 100) || 0) < hc().advMin) return false;
    return true;
  }
  const oasisTurn = () => ALTERNATE ? !advDue() : OASIS_FIRST;
  const heroAttackSent = () => GM_setValue('oasisSinceAdv', (GM_getValue('oasisSinceAdv', 0) || 0) + 1);
  const HEALTH_FRESH_MIN = 15;
  const HOLD_HERO_OASIS_MIN = 90;   // ateina puolimas per tiek min. – į oazes herojaus nesiųsti (gins kaimą)
  const HOLD_HERO_ADV_MIN = 240;    // ...į nuotykius – per tiek min.      // sveikatą prieš oazę perskaityti iš naujo, jei senesnė nei tiek min.
  const OASIS_MAX_LOSS = 80;        // didžiausias leistinas prognozuojamas sveikatos nuostolis (taškais)
  const OASIS_MIN_HEALTH = 25;      // nesiųsti, jei sveikata mažesnė (prognozė vis tiek turi palikti ≥ OASIS_KEEP_HEALTH)
  const OASIS_KEEP_HEALTH = 20;     // po kovos turi likti bent tiek sveikatos (prognozuojant – su atsarga nuo mirties)
  // Karžygio nustatymai (langas „Karžygys“, GM heroCfg) – numatytieji iš konstantų aukščiau
  const hc = () => ({ oasisMin: OASIS_MIN_HEALTH, oasisKeep: OASIS_KEEP_HEALTH, oasisMaxLoss: OASIS_MAX_LOSS, advMin: HERO_MIN_HEALTH, clear: HERO_CLEAR, adv: HERO_ADVENTURES, defHelp: true, hpValue: HERO_HP_VALUE, ...(jget('heroCfg', {}) || {}) });
  const OINTMENT_BELOW = 40;        // sveikata žemiau – naudoti tepalus (po ≤ OINTMENT_MAX_USE), kad herojus galėtų vėl pulti oazę
  const OINTMENT_MAX_USE = 10;      // tepalų vienu kartu – ne daugiau (kad herojus greitai vėl eitų į oazę)
  const OINTMENT_TO = 85;           // tepalai: kai sveikata per maža oazėms – pagydyti iki tiek % (1 tepalas = 1 %)
  const OASIS_SAFETY = 1.2;         // atsarga gynybai (gyvūnų gynyba dauginama iš šio skaičiaus)
  const HERO_OASIS_MAX_MIN = 60;     // oazių VALYMAS nuo gyvūnų (herojus / armija): ne toliau kaip tiek min. kelio į vieną pusę
  const HERO_SPEED = 7;              // herojaus greitis (lauk./val., be daugiklio) – su raiteliu gali būti didesnis, tad riba saugi
  const heroReach = () => Math.min(OASIS_MAX_DIST, HERO_OASIS_MAX_MIN / 60 * HERO_SPEED * TROOP_SPEED);   // x5: 14 lauk.; x3: 14
  const OASIS_MAX_DIST = 40;         // karžygio oazių paieškos spindulys (laukeliais); ieškoma nuo ARTIMIAUSIŲ, toliau – tik kai arti viskas jau padaryta
  const EI_ATTACK = 120;            // Imperatoriaus raitelio puolimas (be kalvės patobulinimų)
  const OASIS_EI_MAX = 30;
  // HEROJUS + ARMIJA: į oazę su gyvūnais kartu eina ir pėstininkai (bei visi EI), jei kova neišeina į minusą:
  // premija už nukautus gyvūnus (~OASIS_BONUS_PER_UP resursų už 1 gyvūno išlaikymo vnt., iš tavo ataskaitos: 9 vnt. → 1 440) ≥ žuvusių karių kaina
  const OASIS_STOCK_PER_ANIMAL = 60, OASIS_STOCK_MAX = 8000;   // oazės sandėlis ≤ ~2000 kiekvienos žaliavos (ataskaita 76|31: 1311/2000/1311/2000)
  const OASIS_ARMY = true, OASIS_BONUS_PER_UP = 100, ARMY_MAX_MIN = 60, ARMY_NOHERO_MIN = 60, OASIS_STOCK_GUESS = 400;   // pėstininkai į oazes su gyvūnais – iki 20 min. kelio į vieną pusę (toliau – herojus su raiteliais)
  const UNIT_ATT_R = { t1: 40, t3: 70, t5: 120 }, UNIT_COST_R = { t1: 400, t3: 600, t5: 1410 };          // daugiausia EI kartu su herojumi
  const EI_BUSY_COST = 25;          // EI, išėjęs su herojumi, negali plėšti kitur – kad prieš 1 gyvūną nesiųstų 30 EI
  const HERO_MOUNTED = true;        // herojus su žirgu – kovoje skaičiuojamas kaip raitelis
  const HERO_HP_VALUE = 1000;       // 1 % herojaus sveikatos vertė resursais (renkantis, kiek EI siųsti su herojumi; keičiama lange „Karžygys“)
  const OASIS_EI_MAX_DEATHS = 1;    // pirmenybė – kad nežūtų nė vienas; 1 leidžiamas tik jei kitaip oazės nepulsim        // toliausias atstumas, kurį verta ieškoti (laukeliais)
  const OASIS_DETAILS_PER_SCAN = 25;     // kiek oazių su gyvūnais vienu skenavimu patikrinti išsamiai
  const OASIS_WINDOWS_PER_SCAN = 5;      // kiek žemėlapio langų vienu skenavimu
  const OASIS_NEXT_WIN = [1, 3];
  const OASIS_EMPTY_WAIT = [40, 70];   // apėjus visą zoną ir neradus – kitas ratas tik po tiek min.         // nieko neradus – po tiek min. tikrinami kiti (tolimesni) langai
  const ARMY_MIN_PROFIT = 4000;     // PIRMENYBĖ: oazės su numatomu pelnu (grobis + premija − žuvę kariai) ≥ tiek renkamos pirmos (1 žiurkei – nevaikščioti su 490 legionierių, kol yra ką geriau)
  const ARMY_LOW_PROFIT = 100;      // REZERVAS: jei ≥ ARMY_MIN_PROFIT oazių nėra, o kariai / karžygys stovi be darbo (ypač žaidimo pradžioje, kai armijos nėra) – eina ir dėl mažesnio pelno (≥ tiek)…
  const ARMY_LOW_MAX_H = 1.0;       // …bet tik jei kelionė pirmyn-atgal ≤ tiek valandų (dėl 400 res. nevaikščioti valandų valandas)
  const armyRoundH = (dist, t1, t3) => 2 * dist / ((t1 > 0 ? 6 : t3 > 0 ? 7 : 14) * TROOP_SPEED);   // armijos kelionė pirmyn-atgal (val.): lėčiausias kareivis lemia greitį
  const OASIS_MIN_XP = 1;           // per menka oazė (gyvūnų išlaikymo suma, pvz. 1 žiurkė = 1) – nevaikščioti; tiek pat ~ XP ir grobio // kiek artimiausių oazių detaliai apžiūrėti per kartą
  const OASIS_RESPECT_PROTECTION = false;  // patikrinta: laisvos oazės puolimas pradedančiojo apsaugos nenutraukia
  // Narvai (jungiklis „Narvai“): gaudyti tik stipriausius gyvūnus – oazė turi būti sudaryta TIK iš šių rūšių
  const CAGE_ANIMALS = ['u36', 'u37', 'u38', 'u39', 'u40'];   // top 5: vilkas, lokys, krokodilas, tigras, dramblys
  // Patikrinta žaidime: narvai gaudo nuo SILPNIAUSIŲ (u31 → u40). Todėl mišri oazė tinka, jei silpnų mažai:
  const CAGE_WEAK_MAX = 3;          // kiek daugiausia silpnų gyvūnų (ne iš CAGE_ANIMALS) gali „suvalgyti“ narvus
  const CAGE_MIN_STRONG = 2;        // kiek bent stiprių turi būti sugauta, kad verta
  // Gyvūnų gynyba [prieš pėstininkus, prieš raitelius] ir išlaikymas (XP ~ išlaikymas). Voras patikrintas žaidimo simuliatoriumi.
  const ANIMALS = {
    u31: { n: 'žiurkė',    d: [25, 20],   up: 1 }, u32: { n: 'voras',   d: [35, 40],   up: 1 },
    u33: { n: 'gyvatė',    d: [40, 60],   up: 1 }, u34: { n: 'šikšnosparnis', d: [66, 50], up: 1 },
    u35: { n: 'šernas',    d: [70, 33],   up: 2 }, u36: { n: 'vilkas',  d: [80, 70],   up: 2 },
    u37: { n: 'lokys',     d: [140, 200], up: 3 }, u38: { n: 'krokodilas', d: [380, 240], up: 3 },
    u39: { n: 'tigras',    d: [170, 250], up: 3 }, u40: { n: 'dramblys', d: [440, 520], up: 5 },
  };

  // ===== NAUJA PASKYRA / LENKTYNĖS DĖL 2 KAIMO =====
  // RACE_MODE = true: laukai neaplenkia gido (TraviTools x2) – resursai eina kultūros taškams, rezidencijai ir įsikūrėjams.
  // EARLY_RESIDENCE = false: rezidencija 10 – gido vietoje (po rotušės ir švenčių), ne iš karto.
  const SKIP_CROP_FIELDS = true;     // pradžioje grūdų laukai nekeliami (resursai – kitiems laukams); išjungti ranka, kai norėsi (išimtis: laisvi grūdai < FREE_CROP_MIN)
  const RACE_MODE = true;
  const RACE_FIELD_AHEAD = 4;   // kiek neįvykdytų pastatų žingsnių laukų eilė gali „aplenkti“ (0 = laukai tik iki pirmo neįvykdyto pastato)
  const EARLY_RESIDENCE = false;

  // ===== PLĖTIMASIS =====
  const EARLY_FIELDS_UNTIL = 9;     // naujame kaime: kol laukai (be grūdų) vidutiniškai < 9 – pastatai tik iki 5 lygio (Gyvenamasis iki 10)
  const EARLY_BLD_MAX = 5;
  const EXPANSION_MAX_LVL = 10;     // Rezidencija ir Rūmai keliami tik iki 10 (kol nepaprašysi daugiau)
  const CP_WATCH = false;           // v21.95: kultūros taškų tikrinimas IŠJUNGTAS (niekam nebereikalingas, kai nėra taupymo įsikūrėjams)
  const SETTLE_FOCUS = true;
  const SETTLE_FOCUS_FIELDS = 6;    // fokusas prasideda, kai laukai (be grūdų) vidutiniškai pasiekia šį lygį        // kol nėra 2 kaimo: keliama tik Rezidencija iki 10, tada 3 įsikūrėjai; visa kita – stop
  const SETTLERS = false;           // v21.95: IŠJUNGTA – jokio taupymo įsikūrėjams, jų treniravimo ir vietų paieškos; nauja gyvenvietė – tavo sprendimas (Rezidenciją pasirenki per „Statybų užsakymus“). Taupymas stabdydavo statybas, treniravimą ir užpildus.
  const SETTLER_SAVE_H = 48;        // pradėti taupyti įsikūrėjams, kai kultūros taškų pakaks per tiek valandų
  const SITE_SCAN_EVERY = [60, 120];  // kas kiek min. ieškoti vietų naujam kaimui
  // ===== PLĖŠIKAVIMAS =====
  const RAIDS = true;               // siųsti Equites Imperatoris į neaktyvius kaimus (iš fermų sąrašo)
  const RAID_EVERY = [8, 16];       // kas kiek min. bandyti siųsti naują plėšimą
  const RAID_MAX_DIST = 25;         // laukeliai
  const RAID_MIN_EI = 3, RAID_MAX_EI = 15;
  const SCOUT_EVERY_H = 24;          // kaimai, kuriuose buvo gynėjų / žvalgyba nepavyko – žvalgom ne dažniau kaip kas 24 val.
  const SCOUT_RECHECK_H = 72;        // kaimas, kuris žvalgyboje buvo BE gynėjų: iš naujo žvalgom tik po 72 val. (ar kai plėšimo ataskaitoje atsirado gynėjų). Resursų kiekis žvalgyti NEBEREIKIA – siunčiam pagal paskutinį grobį
  const BLIND_RAMP = 2.5;            // „aklo“ reido būrio augimas po pilno maišo
  const BLIND_RATE_FLOOR = 10;       // res./val. – mažiausias manomas kaimo atsistatymas (kad kaimas su 0 grobiu nebūtų užmirštas)
  const ACTIVE_RAID = true, ACTIVE_MAX_DIST = 10, ACTIVE_SCOUT_H = 24, ACTIVE_FRESH_H = 2;   // AKTYVŪS žaidėjai: arti, žvalgoma kas 6 val., puolama tik jei ≤2 val. žvalgyba rodo 0 gynėjų
  const RAID_MIN_POP = 5;          // ir labai maži (mesti startai) – jei gyventojų skaičius nekinta
  const RAID_PROFIT_RATIO = 2;
  const PROFIT_STRONG = 4, STRONG_MIN_LOOT = 1500;   // reidas su nuostoliais, bet grobis ≥ 4× žuvusiųjų kaina (ir ≥ 1500) – GERAS: jokių blokų, jokio „valymo“, gynėjų įrašas nebeblokuoja (kaimas 010: 1 žuvęs EI, grobis 10 000+)
  const INF_MIN = 3, INF_MAX = 300;  // pėstininkų (Imperionų/legionierių) reidas į žaidėjo kaimą: nuo–iki
  const INF_MAX_DIST = 25;          // pėstininkai lėti, bet pigūs – ir tolimesni kaimai (artimesni vis tiek pirmiau)
  const HERO_CLEAR = true;          // herojus visada eina į „valymo“ puolimus (jei namie ir sveikatos pakanka)
  const SCOUT_FIRST = true;         // į žaidėjų kaimus – tik po žvalgybos
  const ALLY_INTEL = true, ALLY_REP_EVERY = [20, 40], ALLY_REP_PAGES = 15;   // aljanso „Užpuolimai“: kas 20–40 min., iki 15 puslapių   // skaityti aljanso „Užpuolimai“ kas 30–60 min.
  const CLEAR_MAX_EI = 100;         // „numušti defą“ puolimui – iki tiek EI
  const CLEAR_SAFETY = 1.3;         // gynybos atsarga (siena, kalvės patobulinimai, netikslios vienetų reikšmės)
  const CLEAR_MAX_DEATHS = 3;       // jei be nuostolių neišeina – siunčiami visi EI, jei žūtų ne daugiau kaip tiek      // reidas su nuostoliais laikomas geru, jei grobis ≥ 2× prarastų karių vertė
  const AUTO_LEGIONS = false;       // legionierius ruoši pats – skriptas jų netreniruoja
  const SCOUTS_WANT = 5;
  // v21.69: IŠJUNGTA (žvalgai su kariais tame pačiame puolime neveikia). Anksčiau: Į kiekvieną tuščios oazės reidą pridedamas 1 žvalgas (jei namie jų daugiau nei OASIS_SCOUT_KEEP – kiti lieka žaidėjų kaimų žvalgybai): ataskaitoje turėtų matytis oazės atsargos
  const OASIS_SCOUT = false, OASIS_SCOUT_KEEP = 2;
  const SCOUTS_COUNT_OUT = false;    // false – kol žvalgai žvalgo, namie gaminami nauji (iš viso ~5 + tiek, kiek jų vienu metu išėję)            // kiek žvalgų laikyti
  const BONUS_TO_NEW = true;        // užduočių bendrieji atlygiai ir herojaus kuprinės resursai – tik į NAUJAUSIĄ kaimą
  const SUPPLY = true;              // 1 kaimas papildo kitus kaimus, kol jų laukai < 10
  const SUPPLY_BELOW = 0.50, SUPPLY_TARGET = 0.85;   // kitame kaime žaliavos < 50 % sandėlio → papildyti iki ~85 % (niekada virš talpos)
  const SUPPLY_KEEP = 0.35;         // 1 kaime visada palikti ≥35 % sandėlio (EI ir statyboms)
  // LAUKŲ SPURTAS: kaime jau yra lentpjūvė/plytinė/liejykla, o medienos/molio/geležies laukai dar ne visi 10 → VISI kiti kaimai siunčia resursus
  const SUPPLY_PUSH = true, PUSH_BELOW = 0.50, PUSH_TARGET = 0.50;   // spurto kaimą pildyti, kai žaliava (ir grūdai) < 50 % talpos, iki 50 %
  const PUSH_KEEP = 0, PUSH_KEEP_CROP = 0.10;   // rėmėjas spurtui gali atiduoti VISKĄ, išskyrus 10 % klėties grūdų
  const PUSH_DONOR_AVG = 8;         // remti spurtą gali tik kaimas, kurio medienos/molio/geležies laukai vidutiniškai ≥ 8   // spurto kaimą pildyti, kai žaliavos < 80 % sandėlio, iki ~95 %
  const SUPPLY_MIN = 300, SUPPLY_EVERY = [20, 40];   // siųsti bent 300 (naujo kaimo sandėlis tik 800), kas 20–40 min.
  // ===== NAUJO KAIMO SPURTAS: pirmas NEWV_H val. naujausias kaimas lankomas kas ~NEWV_VISIT_MIN min., ten statoma be pertrūkių, o kiti kaimai siunčia resursus =====
  const NEWV = true, NEWV_H = 12, NEWV_VISIT_MIN = 3;
  const NEWV_FILL = 0.9, NEWV_BELOW = 0.7;            // naujame kaime žaliava < 70 % sandėlio → papildyti iki 90 % (įskaitant pakeliui esančius siuntinius)
  const NEWV_MIN = 200, NEWV_DONOR_KEEP = 0.25;       // siųsti bent 200; rėmėjas palieka ≥ 25 % savo sandėlio (grūdų – 50 %)
  const NEWV_DONOR_EVERY = [3, 6], NEWV_PULL_EVERY = 5;   // rėmėjas siunčia kas 3–6 min.; naujas kaimas „pasikviečia“ turtingiausią rėmėją kas ≥ 5 min.
  const NEWV_SPRINT = { timer: 600, max: 45, rest: 2, overdue: 25 };   // sprintas naujame kaime: statybos ≤ 10 min., iki 45 min. iš eilės
  const EI_TRAIN_SHARE = 0.12;
  const EI_RUSH_H = 12, EI_RUSH_SHARE = 0.6;
  const RUSH_CROP_FC = 60;          // EI kepimo metu: grūdų balansas < 60/val. (≈20 EI) → kelti grūdų lauką   // įkūrus 2 kaimą: 12 val. 1 kaime tik EI (iki 60 % atsargų vienu kartu)      // arklidėse – iki tokios atsargų dalies vienu kartu
  // ===== GYNYBA =====
  const DUMP = true;                // artėjant puolimui – resursai virš slėptuvės paverčiami kariais (ir NPC, jei reikia)
  const DUMP_AT_MIN = 12;           // likus tiek min. iki puolimo
  const DUMP_MIN_OVER = 1000;       // gelbėti, jei virš slėptuvės ≥ tiek resursų
  // v22.27: gelbėjimas KELIAIS ĖJIMAIS – likus 25, 12 ir 4 min. iki puolimo (kas liko ar priaugo po ankstesnio ėjimo – vėl į karius / kitą kaimą / NPC)
  const DUMP_PASSES = [25, 12, 4];
  const DUMP_SEND_MIN = 500;        // likutį virš slėptuvės siųsti į kitą savo kaimą, jei ≥ tiek
  const DUMP_NPC = false;          // v22.29: gelbėjimas prieš puolimą AUKSO NENAUDOJA (NPC išjungtas visam laikui – puolimų daug, auksas išsektų)
  const DUMP_NPC_MIN = 1500;        // NPC (3 auksai) – tik jei po treniravimo virš slėptuvės liko ≥ tiek
  const DUMP_MAX_UNITS = 3000;      // v22.27: buvo 200 – su dideliu sandėliu likdavo daug resursų priešui (riba dabar – grūdų balansas)
  const DODGE = true;               // prieš atvykstant puolimui išvesti EI ir žvalgus į tuščią oazę (grįš patys)
  const DODGE_SEC = 150;            // kiek sekundžių prieš atvykimą

  // ===== RESURSŲ LYGINIMAS =====
  const MARKET_TRADE = true;        // turguje skelbti 1:1 pasiūlymus: perteklius → trūkstama žaliava
  const MARKET_HIGH = 0.85;         // perteklius, jei užpildyta ≥85 %
  const MARKET_LOW = 0.40;          // trūksta, jei <40 %
  const MARKET_EVERY = [90, 150];   // kas kiek min. daugiausia vienas pasiūlymas
  const EMPTY_OASIS_RAID = true;     // plėšti tuščias laisvas oazes kariais (legionieriais, vėliau EI)
  const EO_MIN_TROOPS = 2, EO_GROUP = 4;   // (dvigubai: oazės grįžta pilnais maišais)   // į vieną tuščią oazę – po 3 (likę 2 – irgi siunčiami); kiti kariai – į kitas oazes
  const EO_R0 = 10, EO_R_STEP = 8;     // oazių paieška pradedama nuo EO_R0 laukelių ir plečiama po EO_R_STEP TIK kai arti nebėra kur efektyviai siųsti karių
  const EO_MAX_DIST = 36;            // oazės kariais (tuščios, silpnos, su gyvūnais): nuo ARTIMIAUSIŲ vis toliau, kai arti jau išvalyta / plėšta (anksčiau 10 laukelių / 20 min. – per mažai)
  // AUKSO KLUBAS: įjungiamas mygtuku šoniniame skydelyje (GM 'goldClub'). Įjungtas – tuščios oazės per „Fermų“ sąrašą „Tuscios oazes“ + sąrašas „Kaimai“; išjungtas – kariai siunčiami tiesiai per Susibūrimo vietą
  const goldOn = () => !!GM_getValue('goldClub', false);
  // REIDŲ JUNGIKLIAI (šoninė juosta): oazių reidai (legionieriai/EI tiesiogiai ir per Aukso klubo sąrašą, legionierių armija į gyvūnus, karžygio oazės) ir
  // gyvenviečių (žaidėjų kaimų) reidai (žvalgai + kariai, Aukso klubo „Kaimai“ sąrašas). Išjungus – nauji reidai nebesiunčiami; jau išsiųsti kariai grįžta kaip įprasta.
  // TUŠČIŲ OAZIŲ REIDAI (grobis maždaug 1000 iš 20 oazių – neapsimoka): pagal nutylėjimą IŠJUNGTI. Tada legionieriai ir imperionai VALO GYVŪNUS (legArmyChore: pelnas = grobis + ~160 res. už kiekvieną nužudytą gyvūno „upkeep“ – nuostolių),
  // o oazių pasirinkimas eina tik iš pelno skaičiavimo (žr. onEoScan, „pėstininkų armija“). Įjungimas – mygtukas šoninėje juostoje.
  const emptyOn = () => GM_getValue('emptyRaid', false) === true;
  // KARŽYGIS Į OAZES: tik kai taškų režimas = JĖGA ('atack'); režimu „resursai“ ('deff': 1 jėga + 3 resursai) karžygis į oazes NEINA (nei vienas, nei su EI).
  // Karžygio būrys – tik herojus + EI (greiti raiteliai); pėstininkai (legionieriai/imperionai) eina ATSKIRAI (legArmyChore), kad nelėtintų EI.
  const heroOasisOk = () => GM_getValue('heroPtsMode', HERO_FIGHT ? 'atack' : 'deff') === 'atack';
  const HERO_ARMY_INFANTRY = false;
  const raidOasOn = () => GM_getValue('raidOas', true) !== false, raidVilOn = () => GM_getValue('raidVil', true) !== false;
  // TURGAVIETĖS MYGTUKAS (šoninė juosta): 'on' – viskas (siuntimai tarp kaimų + prekyba: pasiūlymai, grūdų pirkimas, NPC);
  // 'send' – tik siuntimai tarp kaimų (be prekybos ir NPC); 'off' – turgavietė nenaudojama visai (nei siuntimų, nei prekybos)
  const mktMode = () => { const m = GM_getValue('mktMode', 'on'); return m === 'send' || m === 'off' ? m : 'on'; };
  const mktNoTrade = () => mktMode() !== 'on', mktNoSend = () => mktMode() === 'off';
  const FL_NAME = /Tuscios oazes|Tuščios oazės/i;
  const EI_IDLE_OASES = true;       // laisvi EI (nėra žaidėjų fermų) – tolimesnės tuščios oazės
  const FL_USE_EI = false;          // EI tuščių oazių nepuola – jie skirti žaidėjų kaimams
  const FL_LEG = { t1: 15 };          // į kiekvieną oazę – bent 15 legionierių (kaip tiesioginiame režime)
  const FL_EI = { t5: 4 };           // kai namie yra Imperatoriaus raitelių – po 2 EI (neša 200)
  const FL_MAX_MIN = 60;             // legionieriai į oazes – ne toliau nei 1 val. kelio į vieną pusę (x5: 12 lauk.); toliau per kelionę atsiranda gyvūnų (v21.06 buvo 120 min. – tai didino nuostolius)             // legionieriai: oazės iki ~36 langelių (x5: 12 lauk./val. → 180 min., kaip tiesioginiame režime EO_MAX_DIST)
  const FL_MAX_MIN_EI = 40;          // Imperatoriaus raiteliai: ≤40 min.
  // karių greičio daugiklis pagal serverį: x3 – išmatuota (legionierius 5 lauk. = 25 min → ×2); x5 – išmatuota (34,83 lauk. = 2:49:44 → ~12,3 lauk./val. → ×2); kitiems – spėjimas, patikrinti pirmu reidu
  const TROOP_SPEED = ({ 1: 1, 2: 2, 3: 2, 5: 2, 10: 4 })[+((location.hostname.match(/\.x(\d+)\./) || [])[1] || 1)] || 1;
  const FL_SPEED_LEG = 6 * TROOP_SPEED, FL_SPEED_EI = 14 * TROOP_SPEED;   // laukeliai per valandą
  // EI plėšimų nuotolis = TAS PATS KELIO LAIKAS kaip legionierių INF_MAX_DIST (EI greitesni → toliau): 25 × 14/6 ≈ 58 lauk. Riba EI_REACH_CAP – toliau EI nešina vis mažiau (kelionė 2×, grobis tas pats),
  // o ir žemėlapio apžvalga (FARM_RADIUS) siekia tik ±38 × ±31 laukelių
  const EI_REACH_CAP = 40;
  const EI_RAID_MAX_DIST = Math.max(RAID_MAX_DIST, Math.min(EI_REACH_CAP, Math.round(INF_MAX_DIST * FL_SPEED_EI / FL_SPEED_LEG)));
  const FL_PARTIAL_COOLDOWN_H = 3;   // paskutinis reidas ne pilnu maišu → tos oazės nepulti tiek valandų
  const DODGE_OASIS_FRESH_MIN = 90;   // išvedimui nuo puolimo tinka tik tokia šviežia (iš žemėlapio) tuščios oazės žinia
  const FL_MAX_SLOTS = 60;           // kiek daugiausia oazių laikyti sąraše
  const FL_SIZE_MAX = 60;           // pilnu maišu grįžus – grupė į tą oazę auga ×1,5 (iki tiek); menkas grobis – mažėja
  const FL_EVERY = [5, 9];           // kas kiek min. tikrinti: grįžę kariai (≥2) iškart vėl išsiunčiami, nelaukiant visų           // tik artimos – kitaip kiti aplenkia
  const EO_EVERY = [6, 12];         // kas kiek min. tikrinti, ar kariai namie
  const EO_COOLDOWN = [80, 140];    // tos pačios oazės nepulti dažniau (min.)
  const EO_COOLDOWN_FULL = [50, 80];   // praeitą kartą pilnas maišas – grįžtam greičiau
    const EO_GROUP_MAX = 24;           // EI į vieną oazę daugiausia (auga po +1, kai praeitas maišas pilnas)
  const EO_COOLDOWN_POOR = [150, 240];   // praeitą kartą < 30 % maišo – oazę plėšia kiti, rečiau
  const EI_FAR_MAX_MIN = 45;        // laisvi EI – oazės iki tiek minučių kelio į vieną pusę (~1,5 val. su grįžimu)
  const EI_FAR_EXT_MIN = 75;        // tik kai visos oazės iki EI_FAR_MAX_MIN jau plėštos, o EI liko – iki tiek min. (~2,5 val. su grįžimu)
  const EI_FAR_SCAN_MIN = 90;       // tolimų oazių žemėlapį perskenuoti ne dažniau (min.)
  const EI_CLEAR_WEAK = true;       // EI išvalo silpnas oazes (keli žvėreliai), jei prognozė – 0 žuvusių
  const EI_CLEAR_WEAK_MAX = 15;     // daugiausia EI tokiam valymui
  const MARKET_CROP_RATIO = 1.0;    // bendri 1:1 mainai (perteklius → trūkumas)
  const CROP_BUY_BELOW = 0.15;      // grūdų < 15 % klėties – pirkti grūdus turguje
  const CROP_BUY_TO = 0.50;         // pirkti, kol grūdų bus ~50 % klėties
  const CROP_RATIO_FREE = 2.0;      // po naujoko apsaugos: už 1000 žaliavos – 2000 grūdų (ir perkant, ir siūlant); apsaugoje tik 1:1
  const CROP_BUY_AMT = 1000;        // savas pasiūlymas: 1000 žaliavos už 1000 grūdų
  const CROP_BUY_MIN_GIVE = 500;    // pirkimui turėti bent tiek kurios nors žaliavos
  const CROP_BUY_MAX_MIN = 45;      // priimti pasiūlymą, tik jei prekeiviai atveža per ≤45 min.
  const CROP_BUY_EVERY = [30, 50];  // ne dažniau kaip kas tiek min. (kad nesikrautų daug pasiūlymų)
  const MARKET_MERCHANTS = 2;       // kiek pirklių panaudoti vienam pasiūlymui
  const NPC_TRADE = true;           // NPC mainai už auksą (3 auksai): TIK kai geležis IR grūdai beveik pilni
  const NPC_FULL = 0.90;            // „beveik pilni“
  const NPC_KEEP = 0;               // po mainų pasilikti tiek geležies ir grūdų (talpos dalis); 0 = viską į medieną ir molį
  const NPC_MAX_PER_DAY = 3;        // daugiausia NPC mainų per parą
  const NPC_MAX_GOLD = 3;           // jei kaina didesnė – nekeisti

  // ===== FERMŲ STEBĖJIMAS =====
  const FARM_WATCH = true;          // užrašinėti aplinkinių kaimų gyventojus ir žymėti neaktyvius
  const FARM_EVERY = [600, 780];    // kas kiek min. peržiūrėti aplinką (v21.95: ~2 kartus per parą; anksčiau 150–240 min. – kiekvienas skenavimas ~3 min. kaime, kuriame turėjo būti statoma)
  const FARM_RADIUS = 5;            // 3 = 7×7 žemėlapio langų aplink kaimą (~77×63 laukelių): EI siekia iki EI_RAID_MAX_DIST; apžvalga dalimis, nuo artimiausių
  const FARM_INACTIVE_H = 24;       // tiek valandų neaugo – „galbūt neaktyvus“; dvigubai – „neaktyvus“

  // ===== KARIAI =====
  // Jungiama mygtuku „Kariai“. Treniruoja tik iš pertekliaus, kad kaimo augimas nesustotų.
  // v21.72: kai VISŲ savų kaimų populiacija ≥ ALL_IN_POP – HAMMER kaime VISI resursai (share 1) į karius, partijos iki ALL_IN_MAX, tikrinama kas ALL_IN_EVERY min.
  const ALL_IN_POP = 1500, ALL_IN_MAX = 500, ALL_IN_EVERY = [15, 30];
  const TRAIN_START_POP = 100;      // pradėti, kai kaimo gyventojų ne mažiau
  const TRAIN_UNIT = 't1';          // t1 = legionierius (kareivinėse)
  const TRAIN_SHARE = 0.10;         // vienu kartu išleisti ne daugiau kaip tokią dalį esamų atsargų
  const TRAIN_EVERY = [60, 90];     // kas kiek min.
  const TRAIN_MAX_BATCH = 10;       // daugiausia vienetų vienu kartu

  // Reklamos statybos pagreitinimas („Construct 25% faster“) – jungiklis puslapyje; veikia tik kai tu sėdi prie ekrano
  const VIDEO_BOOST = true;
  const PROD_VIDEO = true;          // reklama „+15 % gamyba 8 val.“ kiekvienai žaliavai (tik violetiniai video mygtukai; auksiniai – niekada)
  const AUTO_RELOGIN = true;        // išmetus į lobby – pats paspaudžia „Žaisti dabar“ (tik jei dar prisijungęs prie lobby; slaptažodžio niekada neveda)
  const GAME_WORLD = '';            // pasaulio pavadinimo dalis lobby kortelėje; tuščia = paskutinis žaistas serveris (nustatoma automatiškai)
  const ADV_HARD = true;            // reklama „sunkesnis nuotykis“ (daugiau XP ir resursų, bet didesnis sveikatos nuostolis)
  const ADV_HARD_MIN_HEALTH = 25;   // sunkesnis nuotykis – nebent sveikata < 25 % (į nuotykį vis tiek siunčiama tik nuo hc().advMin)
  const VIDEO_MIN_SEC = 20 * 60;    // naudoti tik statyboms, kurios trunka ilgiau nei 20 min.
  const VIDEO_WAIT = [38, 50];      // kiek sekundžių laukti, kol reklama baigsis (trunka ~30 s)

  // Pastatai: gid = žaidimo kodas, cat = kategorijos skirtukas, slot = fiksuota vieta
  const B = {
    SAWMILL:      { gid: 5,  cat: 3 },
    BRICKYARD:    { gid: 6,  cat: 3 },
    IRON_FOUNDRY: { gid: 7,  cat: 3 },
    GRAIN_MILL:   { gid: 8,  cat: 3 },
    BAKERY:       { gid: 9,  cat: 3 },
    WAREHOUSE:    { gid: 10, cat: 1 },
    GRANARY:      { gid: 11, cat: 1 },
    SMITHY:       { gid: 13, cat: 2 },
    MAIN:         { gid: 15, cat: 1 },
    RALLY:        { gid: 16, cat: 2, slot: 39 },
    MARKET:       { gid: 17, cat: 1 },
    EMBASSY:      { gid: 18, cat: 1 },
    BARRACKS:     { gid: 19, cat: 2 },
    STABLE:       { gid: 20, cat: 2 },
    ACADEMY:      { gid: 22, cat: 2 },
    TOWN_HALL:    { gid: 24, cat: 1 },
    RESIDENCE:    { gid: 25, cat: 1 },
    PALACE:       { gid: 26, cat: 1 },
    TRADE_OFFICE: { gid: 28, cat: 1 },
    WALL:         { gid: 31, cat: 2, slot: 40 },
    CRANNY:       { gid: 23, cat: 1 },
    WORKSHOP:     { gid: 21, cat: 2 },
    HORSE_TROUGH: { gid: 41, cat: 2 },   // romėnų arklių girdykla
    HERO_MANSION: { gid: 37, cat: 2 },   // v22.03: karžygio namai (DEF kaime – 3)
    HOSPITAL:     { gid: 46, cat: 2 },   // v22.83: Ligoninė (reikia Gyvenamojo 10 ir Akademijos 15) – visuose OFF ir HAMMER kaimuose
  };
  const HOSPITAL_LVL = 10;               // v22.83: iki kokio lygio kelti Ligoninę OFF / HAMMER kaimuose (1 lygis – anksti, likę – plano gale)
  // 1 lygio kaina (mediena, molis, geležis, grūdai) ir daugiklis lygiui – „pigaus užpildo“ palyginimui su laukiamu pastatu
  const BCOST = {
    1: [[40, 100, 50, 60], 1.67], 2: [[80, 40, 80, 50], 1.67], 3: [[100, 80, 30, 60], 1.67], 4: [[70, 90, 70, 20], 1.67],   // laukai (rezervui kariams)
    5: [[520, 380, 290, 90], 1.8], 6: [[440, 480, 320, 50], 1.8], 7: [[200, 450, 510, 120], 1.8], 8: [[500, 440, 380, 1240], 1.8], 9: [[1200, 1480, 870, 1600], 1.8],
    10: [[130, 160, 90, 40], 1.28], 11: [[80, 100, 70, 20], 1.28], 13: [[170, 200, 380, 130], 1.28], 15: [[70, 40, 60, 20], 1.28],
    16: [[110, 160, 90, 70], 1.28], 17: [[80, 70, 120, 70], 1.28], 18: [[180, 130, 150, 80], 1.28], 19: [[210, 140, 260, 120], 1.28],
    20: [[260, 140, 220, 100], 1.28], 22: [[220, 160, 90, 40], 1.28], 23: [[40, 50, 30, 10], 1.28], 24: [[1250, 1110, 1260, 600], 1.28],
    25: [[580, 460, 350, 180], 1.28], 26: [[550, 800, 750, 250], 1.28], 31: [[70, 90, 170, 70], 1.28],
    37: [[700, 670, 700, 240], 1.33],   // v22.06: karžygio namai
  };
  const bCost = (gid, lvl) => { const c = BCOST[gid]; return c ? c[0].map(v => Math.round(v * Math.pow(c[1], Math.max(0, lvl - 1)) / 5) * 5) : null; };
  // PIGUS UŽPILDAS: kol laukiama resursų plano pastatui (pvz. Valdovų rūmams), pastatų linija nestovi – keliamas pastatas, kurio
  // vėliau vis tiek reikės pagal planą, jei jo kaina ≤ CHEAP_FILL_SHARE laukiamo pastato kainos; iš viso ≤ CHEAP_FILL_TOTAL vienam laukimui
  const CHEAP_FILL = true;
  const CHEAP_FILL_SHARE = 0.15;
  const CHEAP_FILL_TOTAL = 0.30;
  const CRANNY_N = { HAMMER: 2, RESOURCE: 4 };   // kiek slėptuvių (kiekviena iki 10) – kol užtenka vietos; trūkstant vietos – griaunamos
  const CHEAP_NEW = { 23: [], 19: [[15, 3], [16, 1]], 22: [[19, 3], [15, 3]], 13: [[15, 3], [22, 1]] };   // nauji: slėptuvė, kareivinės, akademija, kalvė – su reikalavimais

  // ---------- PLANAI ----------
  // {f:n} = laukai iki lygio n; papildomai: order:[gid...] pirmenybė, only:[gid...] tik tie laukai, count:k – pakanka k laukų
  // {b:'RAKTAS', l:n} = pastatas iki lygio n. Žingsniai vykdomi iš eilės; neįmanomi žingsniai laikinai praleidžiami.
  // laukų gid: 1 mediena, 2 molis, 3 geležis, 4 grūdai.

  // 1 kaimas: resursinis. Greitas startas antram kaimui (Residence 10), paskui pilnas resursinis kaimas.
  // v22.41: DEF (RESOURCE) kaimuose grūdų laukai keliami, kol jų gamyba < RES_CROP_RATIO × kitų žaliavų vidurkio (imitacija su tikru skriptu, 924 variantai:
  //         be paramos kaimas pastatomas 245 → 185 val.; su parama – be pokyčio). Anksčiau DEF kaime ši taisyklė neveikė (RACE_MODE)
  const RES_CROP_RATIO = 0.85;
  // v22.41: DEF kaime 4 slėptuvės pradedamos, kai medienos/molio/geležies laukai vidutiniškai ≥ RES_CRANNY_FROM (anksčiau – nuo pirmos minutės)
  const RES_CRANNY_FROM = 6;
  const CROP_STUCK_H = 2;           // v22.42: tiek val. laukti vien grūdų – jau aklavietė, keliam grūdų lauką
  const CROP_RATIO = 0.7;            // pirmame kaime grūdų gamyba ≈ 70 % kitų žaliavų vidurkio (t. y. 30 % mažesnė)
  const FIELD_PROD = [3, 7, 13, 21, 31, 46, 70, 98, 140, 203, 280, 390, 525, 700, 925, 1210, 1580, 2060, 2680, 3480, 4520];   // lauko gamyba pagal lygį (santykiui; patikrinta: 5 lygis = 46)
  const FREE_CROP_MIN = 10;
  const WAR_CROP_MIN = 30;           // karo režime: laisvų grūdų < tiek/val. – keliami grūdų laukai (kitos statybos – ne)
  // Užpildas: kai plano pastatui trūksta resursų, pastatų eilė nestovi – keliamas pigus esamas pastatas (gyventojai ir kultūros taškai)
  const FILLER = true;
  // v21.83: RESURSINIUOSE (dev/gynybos) kaimuose plano eilė nebestovi: jei artimiausiam plano pastatui trūksta resursų, statomas kitas plano pastatas, kuriam DABAR užtenka
  // (ir kuris ne brangesnis nei SKIP_AHEAD_FRAC laukiančio kainos – kad pigesni neužgožtų brangaus amžinai). Jei tokio nėra – laukiama kaip anksčiau.
  const SKIP_AHEAD_FRAC = 0.5, SKIP_AHEAD_MIN_DEFF = 2;   // v21.86: kai yra bent 2 gynybos (RESOURCE) kaimai, VISI kaimai (1-as, Hammer, resursiniai) stato šiuo būdu; išimtis – kaupimas įsikūrėjams/EI (FOCUS)
  const FILLER_GIDS = [23, 16, 17, 22, 19, 11, 10, 15, 31, 13, 8];   // (ambasada – tik 1 lygis, ne užpildui) slėptuvė, susib. vieta, turgus, akademija, kareivinės, svirnas, sandėlis, pagr. pastatas, siena, kalvė, malūnas
  const MAIN_OVER_FIELDS = 3;       // užpildas: Gyvenamasis ne aukščiau nei vidutinis laukų lygis + 3 (laukai 5 → iki 8)
  const MAIN_FILL_MAX = 15;          // Gyvenamasis pastatas kaip užpildas – iki šio lygio (pirmiausia už kitus užpildus)
  const MARKET_MAX = 15;            // turgus visuose kaimuose – iki 15 (plane ir kaip užpildas, kai nėra ką statyti)
  const RES_MAIN_MAX = 12;          // fermų (RESOURCE / DEF) Gyvenamasis pastatas – ne aukščiau (v22.35: 12 – galutinis DEF kaimas pagal kaimą A, 2026-11-29)
  const MAIN_MAX = 15;              // 1-as ir 2-as kaimas (Krapštaliukai, 1c) – Gyvenamasis ne aukščiau
  const mainMax = () => ROLE === 'RESOURCE' ? RES_MAIN_MAX : MAIN_MAX;
  // TAVO RIBOS pagal kaimo rolę (galioja ir naujame žaidime): pastatas keliamas ne aukščiau (0 – nestatomas). Planas, užpildai ir pigūs užpildai jų laikosi;
  // tavo „Statybų užsakymai“ – ne (jais gali pakelti ranka)
  const ROLE_CAPS = {
    HAMMER: { SAWMILL: 0, BRICKYARD: 0, IRON_FOUNDRY: 0, EMBASSY: 0 },   // v21.68: Ambasada – tik resursiniuose (dev) kaimuose; off / hammer kaimuose neužimam vietos     // Hammer kaime gamybos bonus pastatų (be Malūno ir Kepyklos) nestatom – nei pagal planą, nei kaip užpildo
    // v22.04: GALUTINIS DEF kaimas pagal vartotoją (2026-11-24 19:51); niekas (planas, užpildai, „pilnas“ taisyklės) aukščiau nekelia. Gyvenamasis – RES_MAIN_MAX (11)
    RESOURCE: { WAREHOUSE: 19, GRANARY: 19, SMITHY: 10, HERO_MANSION: 10, EMBASSY: 1, BARRACKS: 10, ACADEMY: 10, RALLY: 10, TOWN_HALL: 10, RESIDENCE: 10, MARKET: 17, WALL: 13,   // v22.37: Kalvė 10 (legionieriai tobulinami iki 10); v22.35: pagal kaimą A – Turgus 17, Siena 13, Gyvenamasis 12
                SAWMILL: 5, BRICKYARD: 5, IRON_FOUNDRY: 5, GRAIN_MILL: 5, BAKERY: 5, STABLE: 0, WORKSHOP: 0, PALACE: 0, TRADE_OFFICE: 0, HORSE_TROUGH: 0 },
    RESOURCE_START: { EMBASSY: 0, STABLE: 7, SMITHY: 5, HORSE_TROUGH: 0, ACADEMY: 15, WALL: 15, RALLY: 10, TOWN_HALL: 1, BARRACKS: 10, MARKET: 15 },
  };
  // v22.49: Rotušė VISUOSE kaimuose – ne aukščiau TOWN_HALL_MAX (vartotojo nurodymas 2026-12-01). Ranka užsakyti lygiai („Statybų užsakymai“) – nepaliesti
  const TOWN_HALL_MAX = 1;
  const roleCap = b => { if (SCOUT_VIL && (b === 'SMITHY' || b === 'STABLE')) return 99; const c0 = b ? (ROLE_CAPS[ROLE] || {})[b] : undefined, c = c0 === undefined ? 99 : c0; return b === 'TOWN_HALL' ? Math.min(c, TOWN_HALL_MAX) : c; };
  const gidCap = gid => roleCap(Object.keys(B).find(k => B[k].gid === gid));
  // Grūdų laukai (1 kaime): kai yra resursų perteklius (sandėlis ≥ CROP_SURPLUS_FILL) ir laukų eilė neturi kito darbo – po truputį keliamas žemiausias
  const CROP_SURPLUS_ROLES = ['RESOURCE_START'], CROP_SURPLUS_FILL = 0.6, CROP_SURPLUS_MAX = 10;
  // v21.87: valdom grūdų perteklių – jei grūdų sandėlyje >= CROP_FULL_FILL klėties, grūdų laukai NEkeliami jokiu atveju (kad nebūtų taškomi resursai ir nedidėtų perteklius)
  const CROP_SKIP_WHEN_FULL = true, CROP_FULL_FILL = 0.75;
  const FILLER_MAX_LVL = 10;        // tik iki tokio lygio (pigūs)          // jei laisvų grūdų (+/val.) mažiau – skubiai kelti grūdų lauką, nepaisant plano
  // Bendra pirmo kaimo dalis po 2 kaimo (Unofficial Travian „Developing your first villages“ + karinis kaimas)
  const POST_SETTLE = [
    { f: 5 },
    { f: 6 }, { b: 'GRAIN_MILL', l: 2 }, { b: 'MAIN', l: 14 },
    { f: 7 }, { b: 'GRAIN_MILL', l: 3 },
    { f: 8, only: [2] }, { f: 8, only: [1] }, { f: 8, only: [4] }, { f: 8, only: [3] },
    { b: 'WAREHOUSE', l: 12 }, { b: 'GRANARY', l: 12 },
    { b: 'MARKET', l: 10 }, { b: 'WALL', l: 10 },
    { f: 10, only: [1], count: 1 }, { f: 10, only: [2], count: 1 }, { f: 10, only: [3], count: 1 }, { f: 10, only: [4], count: 1 },
    { b: 'SAWMILL', l: 3, gate: [1] }, { b: 'BRICKYARD', l: 3, gate: [2] }, { b: 'IRON_FOUNDRY', l: 3, gate: [3] }, { b: 'GRAIN_MILL', l: 5 }, { f: 10, only: [4], count: 1, needs: [[8, 5]] }, { b: 'BAKERY', l: 3, gate: [4], needs: [[8, 5], [15, 5]] },
    { f: 9 },
    { b: 'MAIN', l: 20 },
    { f: 10 },
    { b: 'SAWMILL', l: 5, gate: [1] }, { b: 'BRICKYARD', l: 5, gate: [2] }, { b: 'IRON_FOUNDRY', l: 5, gate: [3] }, { f: 10, only: [4], count: 1, needs: [[8, 5]] }, { b: 'BAKERY', l: 5, gate: [4], needs: [[8, 5], [15, 5]] },
    { b: 'MARKET', l: 15 }, { b: 'STABLE', l: 10 },
    // karinis kaimas: raitelių bazė
    { b: 'SMITHY', l: 10 }, { b: 'RALLY', l: 10 }, { b: 'STABLE', l: 20 }, { b: 'HORSE_TROUGH', l: 10 }, { b: 'ACADEMY', l: 15 }, { b: 'HORSE_TROUGH', l: 20 },
    { b: 'WAREHOUSE', l: 20 }, { b: 'GRANARY', l: 20 }, { b: 'WALL', l: 20 }, { b: 'RALLY', l: 20 }, { b: 'ACADEMY', l: 20 },
    { b: 'TOWN_HALL', l: 10 }, { b: 'BARRACKS', l: 10 }, { b: 'SMITHY', l: 10 },
  ];

  // 1 kaimas (romėnai, x2) – pagal TraviTools „Fast Second Village“ (x2, romėnai, plėšikas) iki 2 kaimo,
  // toliau – pagal Unofficial Travian „Developing your first villages“ (pirmo kaimo žingsniai po 2 kaimo).
  // Laukų eilė eina atskirai (romėnai stato lauką ir pastatą vienu metu), todėl laukai kyla visada.
  const PLAN_START_X2 = [
    // --- TraviTools x2 (romėnai) ---
    { f: 2, only: [2], count: 1 }, { f: 2, only: [3], count: 1 },
    { b: 'EMBASSY', l: 1 }, { b: 'WAREHOUSE', l: 1 }, { b: 'GRANARY', l: 1 }, { b: 'MAIN', l: 3 },
    { b: 'WALL', l: 3 }, { b: 'MARKET', l: 3 }, { b: 'CRANNY', l: 3 },
    { f: 2, only: [3] }, { f: 2, only: [2] }, { f: 2, only: [1] }, { f: 2, only: [4] },
    { f: 4, only: [1], count: 1 }, { f: 4, only: [2], count: 1 }, { f: 4, only: [3], count: 1 }, { f: 4, only: [4], count: 1 },
    { b: 'BARRACKS', l: 1 }, { b: 'MAIN', l: 7 }, { b: 'WAREHOUSE', l: 3 }, { b: 'GRANARY', l: 3 },
    { f: 3, only: [2] }, { f: 3, only: [1] }, { f: 3, only: [3] },
    { b: 'BARRACKS', l: 3 }, { f: 3, only: [4] },
    { b: 'RESIDENCE', l: 10, early: true }, // išimtis šiai paskyrai (EARLY_RESIDENCE): KT pakanka greitai
    { b: 'ACADEMY', l: 1 }, { b: 'CRANNY', l: 10 }, { b: 'MARKET', l: 7 },
    { b: 'SMITHY', l: 3 }, { b: 'ACADEMY', l: 5 }, { b: 'STABLE', l: 1 }, { b: 'STABLE', l: 3 }, { b: 'RESIDENCE', l: 1 },
    { b: 'STABLE', l: 5 },                 // romėnų Equites Imperatoris reikalauja arklidžių 5 (žaidimo aprašymas)
    // (tyrimai ir raiteliai – automatiškai, žr. RESEARCH / trainChore)
    { b: 'ACADEMY', l: 10 }, { b: 'WORKSHOP', l: 1 }, { b: 'MAIN', l: 10 }, { b: 'TOWN_HALL', l: 1 },
    { b: 'GRANARY', l: 7 }, { b: 'WAREHOUSE', l: 8 },
    { b: 'MAIN', l: 12 }, { b: 'RESIDENCE', l: 3 }, { b: 'RESIDENCE', l: 7 }, { b: 'RESIDENCE', l: 10 },
    // (3 įsikūrėjai – automatiškai, kai rezidencija 10; 2 kaimą įkuri pats)
    ...POST_SETTLE,
  ];
  // x3 – TraviTools „Resource production · speed start“ (vienintelis x3 variantas: be plėšimų, herojaus taškai į gamybą)
  const PLAN_START_X3 = [
    // RESURSŲ BONUS PASTATAI – PIRMENYBĖ: vos tos žaliavos pirmas laukas pasiekia 10 (gate) ir yra Gyvenamasis 5 (needs) – statomi pirmiausia (iki 5 lygio)
    { b: 'SAWMILL', l: 5, gate: [1], needs: [[15, 5]] }, { b: 'BRICKYARD', l: 5, gate: [2], needs: [[15, 5]] }, { b: 'IRON_FOUNDRY', l: 5, gate: [3], needs: [[15, 5]] },
    { f: 2, only: [1], count: 1 }, { f: 2, only: [2], count: 1 }, { f: 2, only: [3], count: 1 }, { f: 2, only: [4], count: 1 },
    { b: 'WAREHOUSE', l: 1 }, { b: 'GRANARY', l: 1 }, { b: 'EMBASSY', l: 1 }, { b: 'CRANNY', l: 3 },
    { b: 'MAIN', l: 3 }, { b: 'WALL', l: 3 }, { b: 'MARKET', l: 3 },
    { f: 2, only: [4] }, { f: 2, only: [1] }, { f: 2, only: [2] }, { f: 2, only: [3] },
    { f: 4, only: [4], count: 1 }, { f: 4, only: [1], count: 1 }, { f: 4, only: [2], count: 1 }, { f: 4, only: [3], count: 1 },
    { b: 'BARRACKS', l: 1 }, { b: 'MAIN', l: 7 }, { b: 'WAREHOUSE', l: 3 }, { b: 'GRANARY', l: 3 },
    { f: 3, only: [1] }, { f: 3, only: [3] }, { f: 3, only: [2] },
    { b: 'BARRACKS', l: 3 }, { b: 'ACADEMY', l: 1 }, { f: 3, only: [4] },
    { f: 5 },                                   // laukų linija neturi stovėti: miškas/molis/geležis iki 5 (grūdai – pagal SKIP_CROP_FIELDS)
    { b: 'RESIDENCE', l: 1 },
    // PLĖŠIMAS ANKSČIAU (patirtis: be plėšimų augimas stoja): Imperatoriaus raiteliams – Akademija 5, Kalvė 3, Arklidė 5
    { b: 'ACADEMY', l: 5 }, { b: 'SMITHY', l: 3 }, { b: 'STABLE', l: 1 }, { b: 'STABLE', l: 5 },
    { f: 6 },                                   // laukai iki 6 – tada įsijungia antro kaimo fokusas (SETTLE_FOCUS)
    // ANTRAS KAIMAS: Rezidencija 10 → 3 įsikūrėjai (šventės – po 2 kaimo)
    { b: 'RESIDENCE', l: 10 },
    // po 2 kaimo
    { b: 'CRANNY', l: 10 }, { b: 'MARKET', l: 7 },
    { b: 'MAIN', l: 10 }, { b: 'ACADEMY', l: 10 }, { b: 'TOWN_HALL', l: 1 },
    { b: 'ACADEMY', l: 15 }, { b: 'HOSPITAL', l: 1 },                 // v22.83: Ligoninė – kiekviename OFF kaime
    { f: 7 },
    ...POST_SETTLE,
    { b: 'HOSPITAL', l: HOSPITAL_LVL },
  ];
  const PLAN_START = PLAN_START_X3;      // patikrintas planas – visiems serveriams (senasis x2 planas paliktas tik kaip atsarginis)



  // 2 kaimas: sostinė (15c / 9c). Palace vietoj Residence.
  const PLAN_CAPITAL = [
    { f: 1, only: [4] },
    { f: 2, only: [1], count: 1 }, { f: 2, only: [2], count: 1 }, { f: 2, only: [3], count: 1 }, { f: 2, only: [4], count: 1 },
    { b: 'MAIN', l: 10 },
    { f: 2 },
    { b: 'WAREHOUSE', l: 3 }, { b: 'GRANARY', l: 3 }, { b: 'RALLY', l: 1 }, { b: 'MARKET', l: 1 }, { b: 'WALL', l: 1 },
    { f: 4, order: [4, 2, 1, 3] },
    { f: 5, only: [4], count: 1 }, { b: 'GRAIN_MILL', l: 1 },
    { b: 'WAREHOUSE', l: 7 }, { b: 'GRANARY', l: 7 },
    { b: 'EMBASSY', l: 1 },
    { b: 'PALACE', l: 1 },
    { b: 'MARKET', l: 3 }, { b: 'WALL', l: 5 },
    { f: 7, order: [4, 2, 1, 3] },
    { f: 5, only: [4], count: 1 }, { b: 'GRAIN_MILL', l: 3 },
    { f: 8, order: [4, 2, 1, 3] },
    { b: 'TOWN_HALL', l: 1 },
    { b: 'WAREHOUSE', l: 12 }, { b: 'GRANARY', l: 12 },
    { b: 'PALACE', l: 10 }, { b: 'WALL', l: 10 },
    { f: 10, order: [4, 2, 1, 3] },
    { f: 5, only: [4], count: 1 }, { b: 'GRAIN_MILL', l: 5 }, { f: 10, only: [4], count: 1, needs: [[8, 5]] }, { b: 'BAKERY', l: 5, gate: [4], needs: [[8, 5], [15, 5]] },
    { b: 'MARKET', l: 10 },
    { f: 12, only: [4] }, { f: 15, only: [4] },
    { b: 'WAREHOUSE', l: 20 }, { b: 'GRANARY', l: 20 }, { b: 'MAIN', l: 20 },
    { b: 'MARKET', l: 15 }, { b: 'WALL', l: 20 },
  ];

  // 3 kaimas: puolimo kaimas (ne sostinė – kad tilptų Great Barracks / Great Stable).
  const PLAN_OFF = [
    { b: 'MAIN', l: 10 },
    { f: 2 },
    { b: 'RALLY', l: 1 }, { b: 'WALL', l: 3 },
    { f: 5, only: [4], count: 1 },
    { b: 'WAREHOUSE', l: 3 }, { b: 'GRANARY', l: 2 }, { b: 'MARKET', l: 1 }, { b: 'RESIDENCE', l: 1 },
    { f: 4 },
    { b: 'WAREHOUSE', l: 8 }, { b: 'GRANARY', l: 3 },
    { b: 'BARRACKS', l: 3 }, { b: 'ACADEMY', l: 5 }, { b: 'SMITHY', l: 3 }, { b: 'STABLE', l: 3 }, { b: 'WALL', l: 8 },
    { f: 6 },
    { b: 'MAIN', l: 14 }, { b: 'WALL', l: 12 },
    { b: 'WAREHOUSE', l: 12 }, { b: 'GRANARY', l: 8 },
    { b: 'BARRACKS', l: 12 }, { b: 'STABLE', l: 10 }, { b: 'ACADEMY', l: 15 }, { b: 'SMITHY', l: 10 },
    { f: 8 },
    { b: 'MAIN', l: 20 },
    { b: 'WAREHOUSE', l: 20 }, { b: 'GRANARY', l: 20 },
    { b: 'MARKET', l: 10 },
    { b: 'BARRACKS', l: 20 }, { b: 'STABLE', l: 20 }, { b: 'SMITHY', l: 20 },
    { f: 10 }, { b: 'WALL', l: 20 },
  ];

  // 4+ kaimai: resursiniai (bendruomenės gido "trečias ir tolesni kaimai").
  // 2 kaimas – HAMMER. PRADŽIA = EKONOMIKA kaip 1 kaime: mediena ir molis iki 10, tada geležis iki 10, sandėliai pagal gamybą,
  // grūdai – tik minimaliai (~25 % kitų žaliavų gamybos, pvz. +200 kai kitos po 800; trūkstamus perkam turguje),
  // tada Rezidencija 10 → 3 kaimas. Kariuomenė (Imperionai) – vėliau, kai bus resursinis 3 kaimas.
  const PLAN_HAMMER = [
    { f: 2, only: [1] }, { f: 2, only: [2] }, { f: 2, only: [3] },
    { b: 'MAIN', l: 5 }, { b: 'WAREHOUSE', l: 5 }, { b: 'GRANARY', l: 3 }, { b: 'RALLY', l: 1 }, { b: 'MARKET', l: 3 },
    { f: 5, only: [1, 2, 3] },
    { b: 'MAIN', l: 10 }, { b: 'WAREHOUSE', l: 7 }, { b: 'GRANARY', l: 5 },
    // EI gamyba Hammer kaime (nuo 2026-11-03): Akademija 5, Kalvė 3, Arklidė 5 → Imperatoriaus raiteliai
    { b: 'BARRACKS', l: 3 }, { b: 'ACADEMY', l: 5 }, { b: 'SMITHY', l: 3 }, { b: 'STABLE', l: 5 },
    // Rūmai – pastatų linijoje, KOL laukų linija kelia laukus iki 10 (kitaip pastatų linija tik keltų sandėlius be reikalo).
    // Sandėlis/klėtis – tik kai pilni (taisyklė „pilnas – kelti be eilės“). Rūmams reikia Ambasados 1; Rūmai 10 → kolonistai 3 kaimui
    { b: 'EMBASSY', l: 1 }, { b: 'PALACE', l: 10 },
    // resursų bonus pastatai – po Rūmų, kai tos žaliavos bent vienas laukas 10
    // (HAMMER kaime Lentpjūvė / Plytinė / Liejykla NESTATOMOS – iš resursinių pastatų tik Malūnas ir Kepykla)
    { f: 8, only: [1, 2, 3] },                          // geležis kyla kartu su mediena ir moliu (Rūmams reikia daug geležies)
    // (Hammer kaime mediena/molis/geležis – ne aukščiau HAMMER_FIELD_MAX; bonus pastatų čia nestatom, tad 10 lygio laukų nereikia)
    // ŠVENTĖS (kultūros taškai): Rotušei reikia Gyvenamojo 10 ir Akademijos 10 (Akademijai – Kareivinių 3)
    { b: 'BARRACKS', l: 3 }, { b: 'ACADEMY', l: 10 }, { b: 'TOWN_HALL', l: 1 },
    { b: 'WAREHOUSE', l: 15 }, { b: 'GRANARY', l: 10 },
    // TIK PO ŠVENČIŲ: kariuomenė – Imperionai
    { b: 'SMITHY', l: 1 },                                                             // Imperionas: Akademija 5 + Kalvė 1
    { f: 5, only: [4], count: 1 }, { b: 'GRAIN_MILL', l: 5 }, { b: 'BAKERY', l: 5, gate: [4], needs: [[8, 5]] }, { b: 'BARRACKS', l: 10 }, { b: 'SMITHY', l: 10 }, { b: 'RALLY', l: 5 },
    { b: 'ACADEMY', l: 15 }, { b: 'HOSPITAL', l: 1 },                 // v22.83: Ligoninė – kiekviename HAMMER kaime
    { b: 'GRANARY', l: 15 }, { b: 'BARRACKS', l: 20 }, { b: 'SMITHY', l: 20 }, { b: 'MAIN', l: 20 },
    { b: 'RALLY', l: 10 }, { b: 'WALL', l: 15 }, { b: 'WAREHOUSE', l: 20 }, { b: 'GRANARY', l: 20 }, { b: 'MARKET', l: 15 },
    { b: 'HOSPITAL', l: HOSPITAL_LVL },
  ];
  // 3+ kaimai – RESURSINIAI (tavo gidas, su žaidimo reikalavimais, kurių gide nebuvo):
  //  Rotušei reikia Akademijos 10 (Akademijai – Kareivinių 3, joms – Susibūrimo vietos 1); Prekybos kontorai – Turgaus 20 IR Arklidės 10
  const PLAN_RESOURCE = [
    // RESURSŲ BONUS PASTATAI – PIRMENYBĖ: vos tos žaliavos pirmas laukas pasiekia 10 (gate) ir yra Gyvenamasis 5 (needs) – statomi pirmiausia (iki 5 lygio)
    { b: 'SAWMILL', l: 5, gate: [1], needs: [[15, 5]] }, { b: 'BRICKYARD', l: 5, gate: [2], needs: [[15, 5]] }, { b: 'IRON_FOUNDRY', l: 5, gate: [3], needs: [[15, 5]] },
    // 1 diena
    { b: 'MAIN', l: 5 }, { b: 'WAREHOUSE', l: 5 }, { b: 'GRANARY', l: 5 },
    { f: 5 },
    // 2 diena
    { b: 'MAIN', l: 10 }, { f: 8 },
    { f: 10, only: [1], count: 1 }, { f: 10, only: [2], count: 1 }, { f: 10, only: [3], count: 1 },   // po vieną medienos/molio/geležies lauką iki 10 – atrakina bonus pastatus
    { b: 'WAREHOUSE', l: 15 }, { b: 'GRANARY', l: 10 }, { b: 'MARKET', l: 10 },
    // 3 diena
    { f: 10 },
    // Resursų bonus pastatai – kai atitinkamos žaliavos bent vienas laukas jau 10 (gate = laukų gid)
    { b: 'SAWMILL', l: 5, gate: [1] }, { b: 'BRICKYARD', l: 5, gate: [2] }, { b: 'IRON_FOUNDRY', l: 5, gate: [3] }, { f: 5, only: [4], count: 1 }, { b: 'GRAIN_MILL', l: 5, gate: [1, 2, 3] }, { f: 10, only: [4], count: 1, needs: [[8, 5]] }, { b: 'BAKERY', l: 5, gate: [4], needs: [[8, 5], [15, 5]] },
    { b: 'RALLY', l: 1 }, { b: 'BARRACKS', l: 3 }, { b: 'ACADEMY', l: 10 },            // Rotušės reikalavimai
    { b: 'TOWN_HALL', l: 10 },                                                       // šventės – automatiškai
    { b: 'MARKET', l: 15 },
    // 4 diena
    { b: 'RESIDENCE', l: 10 },
    // toliau: Siena, talpos. Gyvenamasis fermose – ne aukščiau 10 (RES_MAIN_MAX; nė vienam plano pastatui aukštesnio nereikia),
    // Kalvės ir Pretorijonų fermose nėra (gynybai – legionieriai)
    { b: 'WALL', l: 10 },
    // v22.04: likę galutinio DEF kaimo pastatai (vartotojas 2026-11-24): Susibūrimo vieta 10, Kareivinės 8, Ambasada 1, Kalvė 5, Karžygio namai 10, Gyvenamasis 11, Sandėlis 19, Klėtis 19 (v22.05), Siena 11
    { b: 'RALLY', l: 10 }, { b: 'BARRACKS', l: 10 }, { b: 'EMBASSY', l: 1 },   // v22.31: DEF kareivinės iki 10 (buvo 8)
    { b: 'SMITHY', l: 5 }, { b: 'HERO_MANSION', l: 10 }, { b: 'MAIN', l: 12 },
    { b: 'WAREHOUSE', l: 19 }, { b: 'GRANARY', l: 19 }, { b: 'WALL', l: 13 }, { b: 'MARKET', l: 17 }, { b: 'SMITHY', l: 10 },   // v22.35: galutinis DEF kaimas = kaimas A (2026-11-29), tik Sandėlis 19; v22.37: Kalvė 10
  ];
  const PLAN_RESOURCE_OLD = [
    { b: 'MAIN', l: 10 },
    { f: 2 },
    { b: 'RALLY', l: 1 }, { b: 'WALL', l: 3 },
    { f: 5, only: [4], count: 1 },
    { b: 'WAREHOUSE', l: 3 }, { b: 'GRANARY', l: 2 }, { b: 'MARKET', l: 1 }, { b: 'RESIDENCE', l: 1 },
    { b: 'MAIN', l: 14 }, { b: 'WALL', l: 8 },
    { b: 'WAREHOUSE', l: 8 }, { b: 'GRANARY', l: 3 },
    { b: 'MAIN', l: 20 },
    { f: 8 },
    { f: 10, only: [1], count: 1 }, { f: 10, only: [2], count: 1 }, { f: 10, only: [3], count: 1 }, { f: 10, only: [4], count: 1 },
    { f: 9 }, { f: 10 },
    { b: 'SAWMILL', l: 3 }, { b: 'BRICKYARD', l: 3 }, { b: 'IRON_FOUNDRY', l: 3 },
    { b: 'GRAIN_MILL', l: 4 }, { b: 'BAKERY', l: 3 },
    { b: 'MARKET', l: 10 }, { b: 'TRADE_OFFICE', l: 5 },
    { b: 'WAREHOUSE', l: 15 }, { b: 'GRANARY', l: 12 },
    { b: 'SAWMILL', l: 5 }, { b: 'BRICKYARD', l: 5 }, { b: 'IRON_FOUNDRY', l: 5 },
    { b: 'GRAIN_MILL', l: 5 }, { b: 'BAKERY', l: 5 },
    { b: 'WAREHOUSE', l: 20 }, { b: 'GRANARY', l: 20 }, { b: 'MARKET', l: 15 },
    { b: 'TRADE_OFFICE', l: 10 }, { b: 'TOWN_HALL', l: 10 }, { b: 'WALL', l: 15 },
  ];

  const PLANS = { RESOURCE_START: PLAN_START, HAMMER: PLAN_HAMMER, CAPITAL: PLAN_CAPITAL, OFF: PLAN_OFF, RESOURCE: PLAN_RESOURCE };
  // ======================

  // ---------- Pagalbinės ----------
  const log = (...a) => console.log('[AB]', ...a);
  const rand = (a, b) => Math.floor(a + Math.random() * (b - a + 1));
  const enabled = () => GM_getValue('enabled', false);
  // v23.19: dialogai (confirm / prompt / alert) – kai veiksmas atėjo iš telefono, atsakymą duoda telefonas (kompiuteryje langas neiššoka ir neužšaldo puslapio)
  const RM_HOOK = { until: 0, ans: undefined, used: false, dlg: null, toasts: [] };
  const rmHooked = () => Date.now() < RM_HOOK.until;
  function abConfirm(m) { if (rmHooked()) { if (RM_HOOK.ans !== undefined && !RM_HOOK.used) { RM_HOOK.used = true; return !!RM_HOOK.ans; } if (!RM_HOOK.dlg) RM_HOOK.dlg = { t: 'confirm', m: String(m) }; return false; } return window.confirm(m); }
  function abPrompt(m, d) { if (rmHooked()) { if (RM_HOOK.ans !== undefined && !RM_HOOK.used) { RM_HOOK.used = true; return RM_HOOK.ans == null ? null : String(RM_HOOK.ans); } if (!RM_HOOK.dlg) RM_HOOK.dlg = { t: 'prompt', m: String(m), d: d == null ? '' : String(d) }; return null; } return window.prompt(m, d); }
  function abAlert(m) { if (rmHooked()) { RM_HOOK.toasts.push(String(m).slice(0, 400)); return; } return window.alert(m); }
  // Atidarytas skripto langas (Kariai, Fermos, Vietos) – skriptas laukia, kol uždarysi (bet ne ilgiau 10 min.), kad neperkrautų puslapio
  const uiOpen = () => {
    const el = document.querySelector('#abTrain, #abFarms, #abSites, #abMkt, #abHero, #abStats, #abOrd, #abWv, #abOp, [data-rmwin]');   // v23.19: + telefonu atidarytas langas
    if (!el) return false;
    if (!el.dataset.t) el.dataset.t = String(Date.now());
    return Date.now() - +el.dataset.t < 10 * 60000;
  };
  const later = (sec, fn) => setTimeout(function run() { if (uiOpen()) return setTimeout(run, 3000); if (waveBusy()) return setTimeout(run, 2000); fn(); }, sec * 1000);   // v21.91: bangos metu kitas darbas stoja
  // v23.03: ŽMOGIŠKI TARPAI ×HUMAN_PACE – gyvai 49 % laiko buvo „puslapyje“ (laukimai tarp paspaudimų). Ilgesni nei 2 s laukimai sutrumpinti perpus (ne trumpiau 1,5 s)
  const HUMAN_PACE = 0.5;
  const sleep = (ms, exact) => new Promise(r => { const go = () => (uiOpen() || waveBusy() ? setTimeout(go, 3000) : r()); setTimeout(go, !exact && ms >= 2000 ? Math.max(1500, ms * HUMAN_PACE) : ms); });
  // v23.04: puslapių parsiuntimas fone – žmogaus tempu (kaip spaudinėjant puslapius iš eilės), NE trumpinamas
  const BG_PAGE_GAP = [2500, 6000], REP_GAP = [3000, 8000];
  const num = el => (el ? parseInt(el.textContent.replace(/[^\d]/g, ''), 10) || 0 : 0);
  const jget = (k, d) => { try { return JSON.parse(GM_getValue(k, '')) || d; } catch (e) { return d; } };
  const jset = (k, v) => GM_setValue(k, JSON.stringify(v));

  // Reakcijos laikas: dažniausiai kelios sekundės, bet kartais ir minutė–dvi, retai kelios minutės ("nukrypo dėmesys")
  function humanDelay() {
    if (wakeActive()) return rand(1, 5);           // nakties serija – be ilgų pauzių
    const r = Math.random();                       // greitas žaidėjas: dažniausiai 1–4 s, retai ilgesnė „dėmesio“ pauzė
    const k = HUMAN_PACE;                          // v23.03: perpus trumpiau
    if (r < 0.75) return rand(1, 3.5) * k + 0.5;
    if (r < 0.95) return rand(3.5, 9) * k;
    if (r < 0.992) return rand(9, 25) * k;
    return rand(25, 60) * k;               // retas „dėmesio nukrypimas“ (anksčiau iki 100 s)
  }
  const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = rand(0, i); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const hhmm = ts => new Date(ts).toLocaleTimeString('lt-LT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Vilnius' });

  // ---------- Kaimai ----------
  // v22.44: kaimų eilė = kaip žaidimo šoninėje juostoje (įkūrimo / įgijimo tvarka; paskutinis – naujausias).
  //         Anksčiau rikiuota pagal kaimo ID – bet užkariautų kaimų ID mažesni (jie įkurti seniau, kito žaidėjo), tad „naujausiu“ tapdavo ne tas kaimas
  function allVillages() {
    return [...document.querySelectorAll('#sidebarBoxVillageList .listEntry.village')].map(e => e.getAttribute('data-did')).filter(Boolean);
  }
  function activeDid() {
    const a = document.querySelector('#sidebarBoxVillageList .listEntry.village.active');
    return (a && a.getAttribute('data-did')) || new URL(location.href).searchParams.get('newdid') || 'x';
  }
  const DID = activeDid();
  const offRole = () => allVillages().some(v => roleOf(v) === 'RESOURCE_START') ? 'RESOURCE_START' : 'HAMMER';   // kuris kaimas laikomas „pagrindiniu karinio“ (jei 1 kaimas HAMMER – jis pats)
  // v21.94: ROLĖS PAGAL KAIMĄ (ne pagal įkūrimo eilę): išsaugomos GM rakte „roleMap“ {did: rolė}. Nepasirinkus nieko – kaimas yra DEF (RESOURCE).
  // Pirmą kartą paleidus – įrašomos iki šiol galiojusios (pagal eilę) rolės, kad niekas nepasikeistų; toliau kaimui dingus eilė nebesislenka.
  function legacyRole(did) {
    const vs = allVillages(), h = GM_getValue('hammerDid', 'auto');
    if (h !== 'auto' && vs.includes(String(h))) {
      if (String(did) === String(h)) return 'HAMMER';
      return vs[0] === String(did) ? 'RESOURCE_START' : 'RESOURCE';
    }
    const i = vs.indexOf(did);
    return ROLE_ORDER[i] || 'RESOURCE';
  }
  function roleMapGet() {
    let m = jget('roleMap', null);
    if (!m || !GM_getValue('roleMapInit', false)) {
      const vs = allVillages(); if (!vs.length) return m || {};
      m = {}; for (const v of vs) { const r = legacyRole(v); if (r !== 'RESOURCE') m[v] = r; }
      jset('roleMap', m); GM_setValue('roleMapInit', true);
    }
    return m;
  }
  function roleMapSet(did, role) {
    const m = roleMapGet(); did = String(did);
    if (!role || role === 'RESOURCE') delete m[did];
    else m[did] = role;                                                   // v22.83: OFF ir HAMMER – po kelis kaimus   // OFF – vienas kaimas; v22.81: HAMMER – keli (v22.74 logika jau palaiko)
    jset('roleMap', m);
    for (const v of allVillages()) GM_setValue('trainNext@' + v, 0);
  }
  // v22.94: rolė „OFF + žvalgai“ (OFF_SCOUT) – visur elgiasi kaip OFF (roleOf grąžina RESOURCE_START), papildomai Arklidėje gamina žvalgus, Kalvėje juos tobulina
  function roleRaw(did) {
    if (ROLE_OVERRIDE[did]) return ROLE_OVERRIDE[did];
    return roleMapGet()[String(did)] || 'RESOURCE';
  }
  function roleOf(did) { const r = roleRaw(did); return r === 'OFF_SCOUT' ? 'RESOURCE_START' : r; }
  const isScoutVil = did => roleRaw(did) === 'OFF_SCOUT';
  const SCOUT_VIL_MAX = 500, SCOUT_VIL_SHARE = 0.3, SCOUT_VIL_SMITH = 20;   // kiek žvalgų laikyti (namie + išsiųsti), kokia resursų dalis vienam užsakymui, iki kokio lygio tobulinti
  const defCount = () => { try { return allVillages().filter(v => roleOf(v) === 'RESOURCE').length; } catch (e) { return 0; } };
  const ROLE = roleOf(DID);
  const SCOUT_VIL = isScoutVil(DID);
  const PLAN = SCOUT_VIL ? PLAN_START.concat([{ b: 'STABLE', l: 10 }, { b: 'SMITHY', l: 10 }, { b: 'SMITHY', l: SCOUT_VIL_SMITH }]) : (PLANS[ROLE] || PLAN_RESOURCE);   // v22.94: žvalgų kaimui – Arklidė 10, Kalvė iki 20
  const vkey = k => k + '@' + DID;
  const vget = (k, d) => GM_getValue(vkey(k), d);
  const vset = (k, v) => GM_setValue(vkey(k), v);

  const STUCK_OFF_MS = 4 * 60000;      // v21.63: tiek ilgai ne dorf1 be darbo (ir be žmogaus veiklos) – grįžtam į dorf1, net jei žaidimas nuolat perkrauna puslapį
  let statusEl, paintStatus = () => {}, paintHmRef = () => {};
  function setStatus(t) { try { GM_setValue('lastStatus', { t: String(t).slice(0, 220), ts: Date.now(), r: ROLE, d: DID }); } catch (e) {} if (statusEl) paintStatus(); log(ROLE, DID, t); actLog(t); try { vset('lastSt', { t: String(t).slice(0, 220), ts: Date.now() }); } catch (e) {} }
  // VEIKSMŲ ŽURNALAS: kiekviena būsena ir puslapis su laiku (paskutiniai 400) – matyti, kada ir kodėl skriptas stovėjo
  function actLog(t, k) {
    try {
      const a = jget('actLog', []) || [], last = a[a.length - 1];
      if (last && last.s === t && last.d === String(DID)) { last.n = (last.n || 1) + 1; last.e = Date.now(); if (k) last.k = k; }
      else { const o = { t: Date.now(), d: String(DID), s: String(t).slice(0, 200) }; if (k) o.k = k; a.push(o); }
      const cut = Date.now() - 26 * 3600000;           // v21.90: laikas, ne kiekis – visada ~paskutinės 24 val.
      jset('actLog', a.filter(e => e.t >= cut || (e.e || 0) >= cut).slice(-1500));
    } catch (e) {}
  }
  // v21.94: LAIKO APSKAITA – iš veiksmų žurnalo: kiek laiko (%) skriptas praleido kiekvienam darbui ir kiekviename kaime
  const ACCT_GAP = 15 * 60000;
  const ACCT_GAPNAME = 'Tyla (žurnale nieko >15 min.)';
  function acctClass(s) {
    s = String(s || '');
    if (/^puslapis /.test(s)) return 'Puslapių įkėlimas (navigacija)';
    if (/^(einu|stebimi kaimai)/.test(s)) return 'Perėjimas tarp kaimų';
    if (/dienos užduot|gamybos bonus|reklam|tepal/i.test(s)) return 'Dienos užduotys / reklamos / bonusai';
    if (/atsigaun|pertrauk|miegu|nakties|pauz/i.test(s)) return 'Pauzės (žmogiškos / naktis)';
    if (/išjungta|SUSTABDYTA/.test(s)) return 'Skriptas sustabdytas';
    if (/oaz|plėšim|reid|sąrašas „|sąrašo „|Kaimų sąraš|fermų sąraš|gyvenviet|išsiųsta|puolim|PUOLIM|gynėj|gelbėjim|atsiimu|bangos|EI /i.test(s)) return 'Reidai ir kariuomenės judėjimas';
    if (/hero|nuotyk|karžyg/i.test(s)) return 'Herojus';
    if (/kariai|treniruo|kalvė|tyrim|perpildymas|narv/i.test(s)) return 'Kariai, tyrimai, kalvė';
    if (/turgus|NPC|siunt|resursų|kuprin|spurtas|perkel/i.test(s)) return 'Prekyba ir resursų siuntimas';
    if (/kitas:|centr|eilė pilna|užsakymas|griov|griauna|planas|statyb|lauk|šventė|kultūros|slėptuv|įsikūrėj|laukiam|laukia|nėra ką|NEPAVYKO|taupau|karo režimas|DĖMESIO/i.test(s)) return 'Statybos (planas, eilė, laukimas)';
    return 'Kita';
  }
  function timeAcct(hours, now) {
    now = now || Date.now();
    const from = now - hours * 3600000, a = (jget('actLog', []) || []).filter(e => e && e.s && e.t);
    const cat = {}, vil = {}, vc = {}, key = {}, vis = {}; let total = 0;
    { let run = null; const close = () => { if (run && run.n > 1) { const v = vis[run.d] = vis[run.d] || { n: 0, sum: 0, max: 0 }; const L = run.e - run.s; v.n++; v.sum += L; v.max = Math.max(v.max, L); } run = null; };
      for (const e of a) { if (e.t < from) continue; const d = String(e.d), te = e.e || e.t; if (run && run.d === d && e.t - run.e < 4 * 60000) { run.e = Math.max(run.e, te); run.n++; } else { close(); run = { d, s: e.t, e: te, n: 1 }; } } close(); }
    const add = (o, k, v) => { o[k] = (o[k] || 0) + v; };
    for (let i = 0; i < a.length; i++) {
      const e = a[i], next = i + 1 < a.length ? a[i + 1].t : now, t0 = Math.max(e.t, from);
      let dt = next - t0; if (dt <= 0) continue;
      const c = acctClass(e.s), d = String(e.d), k = String(e.s).replace(/\d+/g, '#').slice(0, 70);
      const eff = Math.min(dt, ACCT_GAP);
      add(cat, c, eff); add(vil, d, eff); vc[d] = vc[d] || {}; add(vc[d], c, eff); add(key, c + ' ▸ ' + k, eff); total += eff;
      if (dt > ACCT_GAP) { const g = dt - ACCT_GAP; add(cat, ACCT_GAPNAME, g); add(vil, d, g); vc[d][ACCT_GAPNAME] = (vc[d][ACCT_GAPNAME] || 0) + g; total += g; }
    }
    return { cat, vil, vc, key, total, vis };
  }
  function showTimeAcct(hours) {
    const old = document.getElementById('abTm'); const h0 = hours || (old && +old.dataset.h) || 24; if (old) old.remove();
    const R = timeAcct(h0), vs = ownVillageList(), vn = d => ((vs.find(v => v.did === d) || {}).name) || d;
    const pct = v => R.total ? (100 * v / R.total).toFixed(1) + ' %' : '–', hh = v => (v / 3600000).toFixed(2) + ' val.';
    const sorted = o => Object.entries(o).sort((a, b) => b[1] - a[1]);
    const box = document.createElement('div'); box.id = 'abTm'; box.dataset.h = String(h0);
    box.style.cssText = 'position:fixed;top:60px;left:50%;transform:translateX(-50%);z-index:100000;background:#fffaf0;color:#222;border:2px solid #555;border-radius:8px;padding:10px;max-height:80vh;overflow:auto;font:12px sans-serif;box-shadow:0 4px 20px rgba(0,0,0,.4);min-width:480px;max-width:96vw';
    const row = ([k, v]) => `<tr style="border-top:1px solid #eee"><td style="padding:2px 8px 2px 0">${k}</td><td style="text-align:right;padding:2px 8px"><b>${pct(v)}</b></td><td style="text-align:right;color:#555">${hh(v)}</td></tr>`;
    box.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px"><b>Laiko apskaita – ką skriptas veikė</b><span><select data-rmlive="1" id="abTmH">${[3, 6, 12, 24].map(x => `<option value="${x}"${x === h0 ? ' selected' : ''}>${x} val.</option>`).join('')}</select> <button id="abTmX" style="border:0;background:#555;color:#fff;border-radius:4px;padding:2px 8px;cursor:pointer">✕</button></span></div>
      <div style="color:#555;margin-bottom:6px">Skaičiuojama iš veiksmų žurnalo: kiekvienos būsenos trukmė = laikas iki kitos. „Tyla“ – kai žurnale ilgiau nei 15 min. nieko nebuvo (skriptas stovėjo, puslapis užšalo arba kompiuteris miegojo).</div>
      <div style="font-weight:bold;margin:4px 0">Pagal veiklą</div><table style="border-collapse:collapse;width:100%">${sorted(R.cat).map(row).join('') || '<tr><td>žurnalas tuščias</td></tr>'}</table>
      <div style="font-weight:bold;margin:10px 0 4px">Pagal kaimą (kiek laiko praleista kaime ir kas ten daugiausia)</div>
      <table style="border-collapse:collapse;width:100%">${sorted(R.vil).map(([d, v]) => { const top = sorted(R.vc[d]).slice(0, 2).map(([c, x]) => c + ' ' + (100 * x / v).toFixed(0) + '%').join('; '); return `<tr style="border-top:1px solid #eee"><td style="padding:2px 8px 2px 0">${vn(d)}</td><td style="text-align:right;padding:2px 8px"><b>${pct(v)}</b></td><td style="color:#555">${top}</td></tr>`; }).join('')}</table>
      <div style="font-weight:bold;margin:10px 0 4px">Apsilankymai kaimuose (kiek trunka vienas apsilankymas)</div><table style="border-collapse:collapse;width:100%">${sorted(Object.fromEntries(Object.entries(R.vis).map(([d, x]) => [d, x.sum]))).map(([d]) => { const x = R.vis[d]; return `<tr style="border-top:1px solid #eee"><td style="padding:2px 8px 2px 0">${vn(d)}</td><td style="text-align:right;padding:2px 8px">${x.n} apsilankymų</td><td style="text-align:right">vid. <b>${(x.sum / x.n / 60000).toFixed(1)} min.</b></td><td style="text-align:right;color:#555">ilgiausias ${(x.max / 60000).toFixed(1)} min.</td></tr>`; }).join('') || '<tr><td>–</td></tr>'}</table>
      <div style="font-weight:bold;margin:10px 0 4px">Statyba baigėsi → skriptas atvyko (v21.99; į vėlavimą įeina ir pauzės/naktis)</div><table style="border-collapse:collapse;width:100%">${(() => { const L = (jget('bLate', []) || []).filter(x => x[0] >= Date.now() - h0 * 3600000), by = {}; for (const [, d, s] of L) (by[d] = by[d] || []).push(s); return Object.entries(by).map(([d, a]) => { a.sort((x, y) => x - y); const med = a[Math.floor(a.length / 2)], ok = a.filter(x => x <= 300).length; return `<tr style="border-top:1px solid #eee"><td style="padding:2px 8px 2px 0">${vn(d)}</td><td style="text-align:right;padding:2px 8px">${a.length} kartų</td><td style="text-align:right">mediana <b>${(med / 60).toFixed(1)} min.</b></td><td style="text-align:right;color:#555">iki 5 min.: ${Math.round(100 * ok / a.length)} %</td></tr>`; }).join(''); })() || '<tr><td>dar nėra duomenų</td></tr>'}</table>
      <div style="font-weight:bold;margin:10px 0 4px">Dažniausios būsenos (daugiausia laiko)</div><table style="border-collapse:collapse;width:100%">${sorted(R.key).slice(0, 18).map(row).join('')}</table>`;
    box.querySelector('#abTmX').onclick = () => box.remove();
    box.querySelector('#abTmH').onchange = e => showTimeAcct(+e.target.value);
    document.body.appendChild(box);
  }
  // ---- v23.09: KARIŲ SKAITIKLIS – kiekvienas treniravimo užsakymas įrašomas (kaimas, vienetas, kiekis, kaina); langas „Kariai per 24 val.“ ----
  const TU_NAME = { t1: 'Legionieriai', t2: 'Pretorionai', t3: 'Imperianai', t4: 'Žvalgai (E. Legati)', t5: 'EI', t6: 'E. Caesaris', t7: 'Taranai', t8: 'Ugn. katapultos', t9: 'Senatoriai', t10: 'Kolonistai' };
  function trainRec(u, n, cost) {
    if (!u || !(n > 0)) return;
    const a = (jget('trainLog', []) || []).filter(e => Date.now() - e.t < 7 * 86400000).slice(-3000);
    a.push({ t: Date.now(), d: String(DID), u, n, c: Math.round(n * (cost || []).reduce((x, y) => x + (+y || 0), 0)) });
    jset('trainLog', a);
  }
  function showTrainStats(h0) {
    const old = document.getElementById('abTr'); if (old) old.remove();
    const h = h0 || 24, a = (jget('trainLog', []) || []).filter(e => Date.now() - e.t < h * 3600000);
    const vs = ownVillageList(), vn = d => ((vs.find(v => String(v.did) === String(d)) || {}).name) || d;
    const units = Object.keys(TU_NAME).filter(u => a.some(e => e.u === u));
    const by = {}; for (const e of a) { const r = by[e.d] = by[e.d] || { n: {}, c: 0, k: 0 }; r.n[e.u] = (r.n[e.u] || 0) + e.n; r.c += e.c || 0; r.k++; }
    const tot = { n: {}, c: 0 }; for (const r of Object.values(by)) { for (const [u, n] of Object.entries(r.n)) tot.n[u] = (tot.n[u] || 0) + n; tot.c += r.c; }
    const fmt = x => Math.round(x).toLocaleString('lt-LT');
    const first = a.length ? Math.min(...a.map(e => e.t)) : Date.now(), span = Math.max(1, (Date.now() - first) / 3600000);
    const td = 'padding:2px 6px;border-bottom:1px solid #ddd;text-align:right', th = 'padding:2px 6px;text-align:right;background:#eee';
    const rowsH = vs.map(v => { const r = by[String(v.did)]; return `<tr><td style="padding:2px 6px;border-bottom:1px solid #ddd"><b>${vn(v.did)}</b></td>${units.map(u => `<td style="${td}">${r && r.n[u] ? fmt(r.n[u]) : '–'}</td>`).join('')}<td style="${td}">${r ? fmt(r.c) : '–'}</td><td style="${td}">${r ? r.k : 0}</td></tr>`; }).join('');
    const box = document.createElement('div'); box.id = 'abTr';
    box.style.cssText = 'position:fixed;top:60px;left:50%;transform:translateX(-50%);z-index:100000;background:#fffaf0;color:#222;border:2px solid #555;border-radius:8px;padding:10px;max-height:80vh;overflow:auto;font:12px sans-serif;max-width:96vw';
    box.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px"><b>Kariai per ${h} val. (skripto užsakyti)</b><span><select data-rmlive="1" id="abTrH">${[6, 12, 24, 48, 168].map(x => `<option value="${x}"${x === h ? ' selected' : ''}>${x === 168 ? '7 d.' : x + ' val.'}</option>`).join('')}</select> <button id="abTrX" style="border:0;background:#555;color:#fff;border-radius:4px;padding:2px 8px">✕</button></span></div>`
      + (a.length ? `<table style="border-collapse:collapse"><tr><th style="padding:2px 6px;background:#eee;text-align:left">Kaimas</th>${units.map(u => `<th style="${th}">${TU_NAME[u]}</th>`).join('')}<th style="${th}">Resursai</th><th style="${th}">Užsak.</th></tr>${rowsH}`
        + `<tr><td style="padding:2px 6px"><b>Viso</b></td>${units.map(u => `<td style="${td}"><b>${fmt(tot.n[u] || 0)}</b></td>`).join('')}<td style="${td}"><b>${fmt(tot.c)}</b></td><td></td></tr>`
        + `<tr><td style="padding:2px 6px;color:#555">per valandą</td>${units.map(u => `<td style="${td};color:#555">${fmt((tot.n[u] || 0) / Math.min(h, span))}</td>`).join('')}<td style="${td};color:#555">${fmt(tot.c / Math.min(h, span))}</td><td></td></tr></table>`
        + (span < h - 0.5 ? `<div style="color:#a50;margin-top:6px">Skaitiklis veikia tik ${span.toFixed(1)} val. (nuo v23.09) – „per valandą“ skaičiuojama iš to laiko.</div>` : '')
        : '<div>Įrašų dar nėra – skaitiklis pradeda skaičiuoti nuo v23.09 įdiegimo.</div>')
      + `<div style="color:#555;margin-top:6px">Skaičiuojami skripto pateikti treniravimo užsakymai (kareivinės, arklidės, dirbtuvės, rezidencija). Rankiniu būdu užsakyti – neįeina.</div>`;
    document.body.appendChild(box);
    document.getElementById('abTrX').onclick = () => box.remove();
    document.getElementById('abTrH').onchange = e => showTrainStats(+e.target.value);
  }
  function showActLog() {
    const old = document.getElementById('abAct'); if (old) { old.remove(); return; }
    const vs = ownVillageList(), vn = d => ((vs.find(v => v.did === d) || {}).name) || d;
    const dd = ts => new Date(ts).toLocaleDateString('lt-LT', { month: '2-digit', day: '2-digit', timeZone: 'Europe/Vilnius' });
    const tt = ts => (Date.now() - ts > 12 * 3600000 ? dd(ts) + ' ' : '') + hhmm(ts);
    const ago = ts => { if (!ts) return '–'; const m = Math.round((Date.now() - ts) / 60000); return m < 90 ? m + ' min.' : (m / 60).toFixed(1) + ' val.'; };
    const esc = x => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const box = document.createElement('div'); box.id = 'abAct';
    box.style.cssText = 'position:fixed;top:60px;left:50%;transform:translateX(-50%);z-index:100000;background:#fffaf0;color:#222;border:2px solid #555;border-radius:8px;padding:10px;max-height:80vh;overflow:auto;font:12px sans-serif;box-shadow:0 4px 20px rgba(0,0,0,.4);min-width:520px;max-width:92vw';
    box.innerHTML = '<div style="display:flex;justify-content:space-between;margin-bottom:6px"><b>Veiksmų žurnalas – paskutinės 24 val. (naujausi viršuje)</b><button id="abActX" style="border:0;background:#555;color:#fff;border-radius:4px;cursor:pointer">✕</button></div>'
      + '<div id="abActS"></div>'
      + '<div style="margin:6px 0"><select data-rmlive="1" id="abActV"><option value="">Visi kaimai</option>' + vs.map(v => `<option value="${v.did}">${esc(v.name || v.did)}</option>`).join('') + '</select> '
      + '<label><input type="checkbox" id="abActK"> tik statybos ir įspėjimai</label></div><div id="abActB"></div>';
    document.body.appendChild(box);
    document.getElementById('abActX').onclick = () => box.remove();
    const render = () => {
      const a = jget('actLog', []) || [], cut = Date.now() - 24 * 3600000;
      const fv = document.getElementById('abActV').value, only = document.getElementById('abActK').checked;
      // suvestinė pagal kaimą
      const sum = vs.map(v => {
        const mine = a.filter(e => e.d === String(v.did) && e.t >= cut), nb = mine.filter(e => e.k === 'b').length;
        const ls = GM_getValue('lastSt@' + v.did, null), lb = +GM_getValue('builtAt@' + v.did, 0) || 0;
        return `<tr><td style="padding:1px 6px"><b>${esc(v.name || v.did)}</b></td><td style="padding:1px 6px">statybų per 24 val.: <b>${nb}</b></td><td style="padding:1px 6px">paskutinė: ${ago(lb)} atgal</td><td style="padding:1px 6px;color:#555">${ls && ls.t ? esc(ls.t.slice(0, 90)) + ' (' + ago(ls.ts) + ')' : '–'}</td></tr>`;
      }).join('');
      document.getElementById('abActS').innerHTML = `<table style="border-collapse:collapse;font-size:11px;background:#f3ecd9">${sum}</table>`;
      const rows = []; let shown = 0;
      for (let i = a.length - 1; i >= 0 && shown < 400; i--) {
        const e = a[i]; if (e.t < cut) break;
        if (fv && e.d !== fv) continue;
        if (only && !e.k) continue;
        shown++;
        const col = e.k === 'b' ? 'background:#e0f5dc' : e.k === 'w' ? 'background:#fff1d6' : '';
        rows.push(`<div style="border-top:1px solid #eee;${col}"><b>${tt(e.t)}</b> ${esc(vn(e.d))}: ${e.k === 'b' ? '✔ ' : e.k === 'w' ? '⚠ ' : ''}${esc(e.s)}${e.n > 1 ? ` <span style="color:#777">(×${e.n}, iki ${hhmm(e.e)})</span>` : ''}</div>`);
        if (!fv && !only) {
          const prev = a[i - 1], endPrev = prev ? (prev.e || prev.t) : 0, gap = prev ? (e.t - endPrev) / 60000 : 0;
          if (gap >= 15) rows.push(`<div style="background:#fdd;color:#900;padding:2px">⚠ ${Math.round(gap)} min. TYLA (${hhmm(endPrev)}–${hhmm(e.t)}): skriptas nieko nedarė${/pertrauka|pauzė|SUSTABDYTAS/.test((prev || {}).s || '') ? ` – priežastis eilutėje žemiau („${esc(prev.s.slice(0, 40))}“)` : ' – naršyklė/kompiuteris miegojo, skirtukas buvo sustabdytas ar uždarytas'}</div>`);
        }
      }
      document.getElementById('abActB').innerHTML = rows.join('') || 'nieko nėra';
    };
    document.getElementById('abActV').onchange = render; document.getElementById('abActK').onchange = render;
    render();
  }

  // ===== v21.91: SINCHRONINĖS BANGOS – kelių kaimų kariai nusileidžia TĄ PAČIĄ sekundę =====
  // Patikrinta gyvame žaidime (nieko nesiunčiant): siuntimas turi 2 žingsnius – (1) forma → POST į /building, atsakyme patvirtinimo puslapis su kelione (.in „Per 0:44:43“),
  // (2) patvirtinimo forma (#troopSendForm, paslėpti laukai + raktas, kurį mygtuko onclick įrašo į „checksum“) → POST. Patvirtinimo formoje yra siuntėjo kaimo id (troops[0][villageId]),
  // todėl kelių kaimų užklausas galima ruošti iš anksto ir paleisti vienu metu. Laikas: serverio „Date“ antraštė (sekundės tikslumu) → ieškom sekundės riboje, taip gaunam laikrodžio nuokrypį.
  const WAVE_LEAD = 150;        // s prieš pirmą siuntimą skriptas „užšąla“ (nieko kito nedaro) ir ruošiasi
  const WAVE_PREP = 40;         // s prieš siuntimą paruošiamas patvirtinimo žingsnis (šviežias raktas)
  const WAVE_MID = 450;         // ms sekundės viduje – taip visos bangos nusileidžia toje pačioje rodomoje sekundėje
  const WAVE_U = { t1: 'Legionierius', t2: 'Pretorionas', t3: 'Imperionas', t4: 'Raitas legatas', t5: 'Imperatoriaus raitelis', t6: 'Cezario raitelis', t7: 'Taranas', t8: 'Ugninė katapulta', t9: 'Senatorius', t10: 'Kolonistas', t11: 'Herojus' };
  const WAVE_T = { 3: 'Puolimas', 4: 'Reidas', 5: 'Pastiprinimas' };
  let _wvC = { t: 0, v: [] };
  let wvOff = 0;                                           // serverio laikas = Date.now() + wvOff
  let waveRunning = false;
  const wavesGet = () => jget('waves', []) || [];
  const wavesActive = () => wavesGet().some(p => p.st === 'laukia' || p.st === 'planuota' || p.st === 'vykdoma');   // v22.01: yra laukiantis / suplanuotas bangų planas ar kampanija
  const wavesSet = a => { jset('waves', a); _wvC = { t: 0, v: [] }; };
  const wvNow = () => Date.now() + wvOff;
  const fmtDur = s => `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  const hms = ts => new Date(ts).toLocaleTimeString('lt-LT', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const wvWorker = (() => {                                // fone esantis skirtukas „uždusina“ setTimeout (≥1 s); Worker laikmačiai – ne
    let w = null, id = 0; const pend = {};
    return ms => new Promise(r => {
      let done = false; const f = () => { if (!done) { done = true; r(); } };
      try {
        if (!w) { w = new Worker(URL.createObjectURL(new Blob(['onmessage=e=>setTimeout(()=>postMessage(e.data.id),e.data.ms)'], { type: 'text/javascript' }))); w.onmessage = e => { const g = pend[e.data]; delete pend[e.data]; g && g(); }; }
        const i = ++id; pend[i] = f; w.postMessage({ id: i, ms });
      } catch (e) { setTimeout(f, ms); }
      setTimeout(f, ms + 1200);                            // jei Worker užblokuotas (CSP) – vis tiek pabundam
    });
  })();
  const wsl = ms => (document.hidden ? wvWorker(ms) : new Promise(r => setTimeout(r, ms)));
  const waveSendAt = (p, l) => p.T - l.dur * 1000 + (p.mid != null ? p.mid : WAVE_MID) + (l.off || 0);
  // v23.30: BANGŲ PATIKIMUMAS. Gyvai 12.12 ir 13.12: vienas būrys išeidavo, kitas gaudavo „Failed to fetch“, o visi likę – „per vėlu“; 104|42 valymo banga
  //  neišėjo (nebuvo herojaus), o 100 katapultų bangos išėjo ir žuvo. Dabar:
  //  • TAIKINIŲ IŠSKAIDYMAS: į VIENĄ kaimą bangos lieka sekundės tikslumu, bet skirtingų kaimų grupės išskaidomos laike (tarpas = paruošimo laikas),
  //    kad variklis spėtų ramiai paruošti kiekvieną grupę. Tikri taikiniai – pirmi (jų laikas nekeičiamas), fake – po jų;
  //  • VĖLUOJANTI GRUPĖ NEBEDINGSTA: jei kaimo grupė nespėja (ir dar nė viena jos banga neišsiųsta) – visa grupė perkeliama vėliau (iki 30 min.);
  //  • VALYMO BANGA NEIŠĖJO → tos pačios atakos katapultų / taranų bangos NESIUNČIAMOS;
  //  • tinklo klaida ruošiant – kartojama; skirtuko „užmigimas“ užrašomas į žurnalą; bangų metu laikomas Web Lock (naršyklei sunkiau užšaldyti skirtuką).
  const WV_SHIFT_MAX = 30 * 60000, WV_PART_MAX = 120000;
  const wvTk = (P, l) => (l.x != null ? l.x : P.x) + '|' + (l.y != null ? l.y : P.y);
  const wvNeed = n => (8 + 2.5 * n) * 1000;                // tiek laiko reikia n bangų paruošimui
  const wvLive = l => !l.sent && !l.firing && !l.err && l.dur != null;
  // v23.35: paruošiama visa nepertraukiama „virtinė“ (bangos ≤ 3 s viena po kitos, iki 80), ne tik pirmos 5 s – kitaip 30 bangų kas 1 s nespėtų
  const wvTrain = a => { a.sort((x, y) => x.t - y.t); const g = [a[0]]; for (let i = 1; i < a.length && g.length < 80; i++) { if (a[i].t - g[g.length - 1].t <= 3000 || a[i].t <= a[0].t + 5000) g.push(a[i]); else break; } return g; };
  function waveStagger(P, legs) {                          // grąžina [{l, d}] – kiek ms vėlinti kiekvieną bangą (nieko nekeičia)
    const by = {};
    for (const l of legs) { const k = wvTk(P, l); (by[k] = by[k] || { k, all: [], live: [] }).all.push(l); if (wvLive(l)) by[k].live.push(l); }
    const gs = Object.values(by).filter(g => g.live.length && !g.all.some(l => l.sent || l.firing)).map(g => {
      const t = g.live.map(l => waveSendAt(P, l)); return { ...g, s: Math.min(...t), e: Math.max(...t), real: g.live.some(l => !l.fake) }; });
    const fixed = Object.values(by).filter(g => g.all.some(l => l.sent || l.firing) && g.live.length).map(g => { const t = g.live.map(l => waveSendAt(P, l)); return { a: Math.min(...t) - wvNeed(g.live.length), b: Math.max(...t) + 3000 }; });
    gs.sort((a, b) => (b.real - a.real) || (a.s - b.s));
    const placed = [...fixed], out = [], info = [];
    for (const g of gs) {
      const need = wvNeed(g.live.length); let d = 0;
      for (let it = 0; it < 500; it++) {
        const a = g.s + d - need, b = g.e + d + 3000, c = placed.find(q => a < q.b && b > q.a);
        if (!c) break; d = Math.ceil((c.b + need - g.s) / 1000) * 1000;
      }
      if (d > WV_SHIFT_MAX) d = 0;
      placed.push({ a: g.s + d - need, b: g.e + d + 3000 });
      if (d > 0) { g.live.forEach(l => out.push({ l, d })); info.push(`${g.k} +${Math.round(d / 1000)} s`); }
    }
    return { out, info };
  }
  function waveRescue(P, legs, force) {                    // vėluojančios grupės: [{l, d}] perkelti arba [{l, err}]
    const now = wvNow(), by = {}, out = [], info = [];
    for (const l of legs) { const k = wvTk(P, l); (by[k] = by[k] || { k, all: [], live: [] }).all.push(l); if (wvLive(l)) by[k].live.push(l); }
    for (const g of Object.values(by)) {
      if (!g.live.length) continue;
      const s = Math.min(...g.live.map(l => waveSendAt(P, l))), need = wvNeed(g.live.length);
      if (!(force && force.has(g.k)) && s - now >= Math.min(need, 6000)) continue;
      const d = Math.ceil((need - (s - now)) / 1000) * 1000 + 1000;
      const part = g.all.some(l => l.sent || l.firing), fakeOnly = g.live.every(l => l.fake);
      if (part && !fakeOnly && d > WV_PART_MAX) { g.live.forEach(l => out.push({ l, err: 'per vėlu – valymo banga jau išėjo, katapultos vėluotų > 2 min.' })); info.push(`${g.k}: atšaukta`); continue; }
      if (g.live.some(l => (l.shiftTot || 0) + d > WV_SHIFT_MAX)) { g.live.forEach(l => out.push({ l, err: 'per vėlu – nespėta ir po 30 min. perkėlimų' })); info.push(`${g.k}: per vėlu`); continue; }
      g.live.forEach(l => out.push({ l, d })); info.push(`${g.k} +${Math.round(d / 1000)} s`);
    }
    return { out, info };
  }
  function waveClearBad(P, legs, L) {                      // tikros atakos katapultų / taranų banga, kai tos atakos PIRMOJI (valymo) banga nepavyko
    if (L.fake) return false;
    const t = legT(L); if (!(t.t7 || t.t8)) return false;
    const c = legs.filter(l => !l.fake && wvTk(P, l) === wvTk(P, L)).sort((a, b) => (a.off || 0) - (b.off || 0))[0];
    return !!(c && c !== L && c.err && !c.sent);
  }
  async function wavePrepR(P, l) {                         // paruošimas su pakartojimu, jei tinklo klaida
    for (let k = 0; ; k++) {
      try { return await wavePrep(P, l); }
      catch (e) { if (k >= 2 || !/fetch|network|tinkl/i.test(e.message) || waveSendAt(P, l) - wvNow() < 4000) throw e; await wsl(600); }
    }
  }
  const wvAwake = (() => { let rel = null; const nm = 'tv-wave-' + Math.random().toString(36).slice(2);
    return on => { try { if (on && !rel && navigator.locks) { navigator.locks.request(nm, () => new Promise(r => { rel = r; })); } else if (!on && rel) { rel(); rel = null; } } catch (e) {} }; })();
  function waveWindow(p) {
    const s = (p.legs || []).filter(l => !l.sent && !l.firing && l.dur != null && !l.err).map(l => waveSendAt(p, l));
    return s.length ? [Math.min(...s) - WAVE_LEAD * 1000, Math.max(...s) + 45000] : null;
  }
  const wavesLive = () => { const now = Date.now(); if (now - _wvC.t > 1000) _wvC = { t: now, v: wavesGet().filter(p => p.st === 'planuota' || p.st === 'vykdoma' || p.st === 'laukia') }; return _wvC.v; };
  function waveBusy() {                                    // true, kol vyksta bangos langas – visa kita skripto veikla (navigacija, laikmačiai) stoja
    const now = Date.now();
    for (const p of wavesLive()) { const w = waveWindow(p); if (w && now >= w[0] && now <= w[1]) return true; }
    return false;
  }
  // KARIŲ REZERVAS: likus WAVE_HOLD_H val. iki bangos siuntimo to kaimo kariai nebesiunčiami nei į reidus, nei į oazes, nei per fermų sąrašus – kad iki siuntimo visi grįžtų namo
  const WAVE_HOLD_H = 3;
  function waveHold(did = DID, hero = false) {
    const now = Date.now();
    for (const p of wavesLive()) for (const l of p.legs || []) {
      if (p.st === 'laukia' && (hero ? (l.troops && l.troops.t11) : String(l.did) === String(did))) return true;   // v21.97: laukiam, kol grįš kariai – jų niekur kitur nesiunčiam
      if (l.sent || l.err || l.dur == null) continue;
      if (hero ? !(l.troops && l.troops.t11) : String(l.did) !== String(did)) continue;
      const at = waveSendAt(p, l);
      if (now >= at - (p.hold != null ? p.hold : WAVE_HOLD_H) * 3600000 && now <= at + 60000) return true;
    }
    return false;
  }
  function waveParseTroops(s) {
    const o = {};
    for (const m of String(s).matchAll(/t(\d{1,2})\s*[:=]\s*(\d+)/gi)) { const k = +m[1], n = +m[2]; if (n > 0 && k >= 1 && k <= 11) o['t' + k] = n; }
    return o;
  }
  // Serverio laikrodžio nuokrypis: „Date“ antraštė rodo sveiką sekundę; ieškom, kada ji pasikeičia (tarp dviejų užklausų) – tai ir yra sekundės riba
  async function waveSync() {
    const offs = []; let prev = null; const t0 = Date.now();
    while (offs.length < 6 && Date.now() - t0 < 14000) {
      const w0 = Date.now(), p0 = performance.now(); let dh = null;
      try { const r = await fetch('/favicon.ico?_wv=' + w0, { method: 'HEAD', cache: 'no-store', credentials: 'include' }); dh = r.headers.get('date'); } catch (e) {}
      const p1 = performance.now();
      if (!dh) { await wsl(120); continue; }
      const sec = Math.floor(Date.parse(dh) / 1000), mid = w0 + (p1 - p0) / 2;
      if (prev && sec === prev.sec + 1) offs.push(Math.round(sec * 1000 - (prev.mid + mid) / 2));
      prev = { sec, mid };
    }
    if (offs.length < 2) throw new Error('nepavyko sinchronizuoti laikrodžio su serveriu');
    offs.sort((a, b) => a - b); wvOff = offs[Math.floor(offs.length / 2)];
    GM_setValue('wvOff', JSON.stringify({ off: wvOff, ts: Date.now(), n: offs.length, spread: offs[offs.length - 1] - offs[0] }));
    return wvOff;
  }
  // v22.30: „ALL“ – bangoje vietoj skaičiaus įrašius ALL (VISI), siunčiami VISI tuo metu namie esantys to tipo kariai. Plane saugoma kaip -1;
  //         prieš siunčiant (ir planuojant) skaičius nustatomas pagal Susibūrimo vietą: iš namie esančių atimami kitų to kaimo bangų fiksuoti skaičiai,
  //         likutis tenka ALL bangai (kelios ALL bangos iš to paties kaimo tam pačiam tipui – dalijasi po lygiai). Rezultatas – l.rt (resolved troops).
  const WV_SIEGE_LATER = 10;   // v22.76: kampanijos kituose cikluose – tiek taranų ir katapultų bangoje
  const WV_ALL = -1, wvIsAll = v => /^\s*(all|visi|viską|visus|max)\s*$/i.test(String(v || ''));
  const wvN = n => n === WV_ALL ? 'VISI' : n;
  const legT = l => l.rt || l.troops || {};
  async function waveResolve(p, avCache) {
    const live = p.legs.filter(l => !l.sent && !l.firing);
    live.forEach(l => { delete l.rt; });
    const dids = [...new Set(live.filter(l => Object.values(l.troops || {}).includes(WV_ALL)).map(l => l.did))];
    for (const did of dids) {
      const av = (avCache && avCache[did]) || await waveAvail(did); if (avCache) avCache[did] = av;
      const legs = live.filter(l => l.did === did), units = new Set();
      legs.forEach(l => { l.rt = {}; for (const [u, n] of Object.entries(l.troops || {})) { units.add(u); if (n > 0) l.rt[u] = n; } });
      for (const u of units) {
        const allL = legs.filter(l => l.troops[u] === WV_ALL); if (!allL.length) continue;
        const fixed = legs.reduce((a, l) => a + (l.troops[u] > 0 ? l.troops[u] : 0), 0);
        const rest = Math.max(0, (av[u] || 0) - fixed), k = allL.length, base = Math.floor(rest / k);
        allL.forEach((l, i) => { const n = base + (i < rest - base * k ? 1 : 0); if (n > 0) l.rt[u] = n; });
      }
    }
    return p;
  }
  // Vieno kaimo būrio paruošimas: forma → patvirtinimo puslapis (NIEKO dar nesiunčiama). Grąžina paruoštą galutinę užklausą ir kelionės trukmę.
  async function wavePrep(p, l) {
    const TX = l.x != null ? l.x : p.x, TY = l.y != null ? l.y : p.y, TT = l.type || p.type, C1 = l.cat1 != null ? l.cat1 : p.cat1, C2 = l.cat2 != null ? l.cat2 : p.cat2;   // v23.15: operacijoje kiekviena banga – savo taikinys
    const r1 = await fetch(`/build.php?newdid=${l.did}&gid=16&tt=2&x=${TX}&y=${TY}`, { credentials: 'include' });
    const d1 = new DOMParser().parseFromString(await r1.text(), 'text/html');
    const fm = [...d1.querySelectorAll('form')].find(f => f.querySelector('input[name^="troop"]'));
    if (!fm) throw new Error('siuntimo formos nėra (nėra Susirinkimo vietos?)');
    const fd = new URLSearchParams();
    for (const el of fm.querySelectorAll('input,select,textarea')) {
      if (!el.name || el.type === 'submit' || el.type === 'button' || el.type === 'radio' || el.type === 'checkbox') continue;
      fd.set(el.name, el.value);
    }
    const avail = {}; let sendN = 0;
    for (let k = 1; k <= 11; k++) {
      const u = 't' + k, inp = fm.querySelector(`input[name="troop[${u}]"]`);
      if (inp) avail[u] = inp.disabled ? 0 : parseInt(clean((inp.closest('td') || inp.parentElement).textContent).replace(/[^\d]/g, ''), 10) || 0;
      let n = legT(l)[u] || 0;
      if (n === WV_ALL) n = inp ? avail[u] : 0;                             // v22.30: neišspręstas ALL – visi namie esantys
      if (inp) fd.set(`troop[${u}]`, n ? String(n) : '');
      if (n && (!inp || inp.disabled || avail[u] < n)) throw new Error(`trūksta ${WAVE_U[u]}: namie ${inp ? avail[u] : 0}, reikia ${n}`);
      if (n > 0) sendN += n;
    }
    if (!sendN) throw new Error('trūksta karių: bangoje 0 karių (ALL – namie nėra nė vieno)');
    if (!fm.querySelector(`input[name=eventType][value="${TT}"]`)) throw new Error('šios siuntimo rūšies forma nesiūlo');
    fd.set('eventType', String(TT)); fd.set('x', String(TX)); fd.set('y', String(TY)); fd.set('villagename', '');
    const okb = fm.querySelector('button[name=ok]'); fd.set('ok', (okb && okb.value) || 'ok');
    const u1 = new URL(fm.getAttribute('action') || '/building', location.origin + '/'); u1.searchParams.set('newdid', l.did);
    const r2 = await fetch(u1.href, { method: 'POST', body: fd, credentials: 'include' });
    const d2 = new DOMParser().parseFromString(await r2.text(), 'text/html');
    const cf = d2.getElementById('troopSendForm');
    if (!cf) { const m = clean((d2.querySelector('.error, .errorMessage, [class*=error]') || {}).textContent || '').replace(/\s+/g, ' ').trim(); throw new Error('patvirtinimo žingsnio nėra' + (m ? ': ' + m.slice(0, 100) : '')); }
    const body = new URLSearchParams();
    for (const el of cf.querySelectorAll('input')) { if (!el.name || el.type === 'submit' || el.type === 'button') continue; body.append(el.name, el.value); }
    for (const el of cf.querySelectorAll('select')) { if (el.name && !body.has(el.name)) body.set(el.name, el.value); }   // v22.73: ir pasirinkimai (kaip naršyklė) – anksčiau nesiųsti
    const btn = [...d2.querySelectorAll('button')].find(b => /checksum/.test(b.getAttribute('onclick') || ''));
    const ck = btn && ((btn.getAttribute('onclick') || '').match(/\.value\s*=\s*'([^']*)'/) || [])[1];
    if (ck == null) throw new Error('nerastas patvirtinimo raktas (žaidimo forma pasikeitė?)');
    body.set('checksum', ck);
    // v22.14: katapultų taikiniai (confirm forma turi select troops[0][catapultTarget1/2]; slėptas input būdavo 99 = atsitiktinai)
    // v22.73: ANTRAS taikinys siunčiamas ir tada, kai pasirinkta „Atsitiktinai“ (99) – anksčiau 99 nebuvo siunčiamas, o antras taikinys formoje yra pasirinkimas,
    // ne paslėptas laukas, todėl žaidimas gaudavo „be antro taikinio“ (gyvai 06.12: 120 katapultų – „atsitiktinai | -“). Žaidimas leidžia 2 taikinius nuo 20 katapultų.
    { const c8raw = legT(l).t8 || 0, c8 = c8raw === WV_ALL ? (avail.t8 || 0) : c8raw, T1 = 'troops[0][catapultTarget1]', T2 = 'troops[0][catapultTarget2]';
      if (c8 > 0) {
        if (C1) body.set(T1, String(C1));
        if (C2 && (cf.querySelector(`[name="${T2}"]`) || c8 >= 20)) body.set(T2, String(C2)); else body.delete(T2);
      } }
    const m = clean((d2.querySelector('.in') || {}).textContent || '').match(/(\d+):(\d\d):(\d\d)/);
    if (!m) throw new Error('nerasta kelionės trukmė');
    const au = new URL(cf.getAttribute('action') || '/building', location.origin + '/'); au.searchParams.set('newdid', l.did);
    return { url: au.href, body: body.toString(), dur: (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) };
  }
  async function waveFire(pr) {
    const r = await fetch(pr.url, { method: 'POST', body: pr.body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, credentials: 'include' });
    const h = await r.text();
    const stillForm = !!new DOMParser().parseFromString(h, 'text/html').getElementById('troopSendForm');
    return { status: r.status, ok: r.ok && !stillForm };
  }
  async function waveWaitUntil(serverMs) {
    for (;;) {
      const rem = serverMs - wvNow();
      if (rem <= 0) return;
      if (rem > 1500) { const x = Math.min(rem - 1200, 5000), t0 = Date.now(); await wsl(x); const ov = Date.now() - t0 - x;
        if (ov > 3000) { actLog(`BANGOS: skirtukas buvo sustabdytas ~${Math.round(ov / 1000)} s (naršyklė užmigdė skirtuką / kompiuteris miegojo)`, 'w'); GM_setValue('wvFrozen', JSON.stringify({ ts: Date.now(), s: Math.round(ov / 1000) })); } }
      else if (rem > 35) await wsl(rem - 30);
      else { while (wvNow() < serverMs) { /* sukam – paskutinės ~30 ms */ } return; }
    }
  }
  // v21.96: KAMPANIJA – po kiekvieno ciklo (bangos išsiųstos) skriptas pats suplanuoja kitą: kariai grįžta po ~dviejų kelionių, siunčiama tas pačias bangas iš naujo.
  // Sustoja: kai taikinio kaimas tampa MANO (koordinatės atsiranda mano kaimų sąraše), pasiekus ciklų skaičių, pritrūkus karių (prieš siunčiant tikrinami VISI būriai – dalinio siuntimo nebūna) arba atšaukus.
  const waveConquered = p => ownVillageList().some(v => v.x === p.x && v.y === p.y);
  function waveMakeNext(p, missed) {
    const lp = p.loop; if (!lp || !lp.on) return null;
    const cyc = p.cyc || 1;
    if (lp.max && cyc >= lp.max) { actLog(`KAMPANIJA ${p.x}|${p.y}: pasiektas ciklų skaičius (${cyc}/${lp.max}) – sustoju`, 'w'); return null; }
    const now = Date.now();
    if (p.opc) {                                                         // v23.20: operacijos ciklas – kitas tikras taikinys, fake į kitus
      const o = p.opc, nx = String((o.list || [])[cyc - 1] || ((o.list || []).slice(-1)[0]) || `${p.x}|${p.y}`), [rx, ry] = nx.split('|').map(Number);
      return { id: 'w' + now + Math.floor(Math.random() * 1000), st: 'laukia', auto: true, autoUntil: now + (lp.waitH || 12) * 3600000, created: now, op: true, opName: p.opName, x: rx, y: ry, type: 3, cat1: 99, cat2: 0,
        mid: p.mid, hold: p.hold, loop: { ...lp }, cyc: cyc + 1, miss: (p.miss || 0) + (missed ? 1 : 0), T: null, opc: o, note: `${cyc + 1}. ciklas – TIKRA į ${nx}`, legs: opMakeLegs(o, rx, ry) };
    }
    // ms paklaida: kiekvieną ciklą bazinė ms ir poslinkiai keičiami atsitiktinai, bet bangų EILĖS TVARKA ir ta pati sekundė išlieka (valymas visada prieš senatorius)
    let src = (!missed && p.legs2 && p.legs2.length) ? p.legs2 : p.legs;
    // v22.21: kiti ciklai automatiškai be taranų (t7) ir katapultų (t8) – jie skirti tik pirmam smūgiui (siena / pastatai); jei kaimą užimi, nenugriaunam jo. Išjungia varnelė „TIK pirmame cikle“.
    // v22.76: ne visai be jų, o SUMAŽINTA iki WV_SIEGE_LATER taranų ir katapultų kiekvienoje bangoje, kurioje jų buvo – kol ateina kitas ciklas, priešas gali
    // pasistatyti Rezidenciją ar sieną: taranai apgriauna sieną, katapultos (jei taikinys „atsitiktinai“) – Rezidenciją; mažai pažeidžia kitus pastatus.
    let siegeCut = false;
    if (!missed && lp.noSiege !== false && !(p.legs2 && p.legs2.length)) {
      const had = src.some(l => (l.troops.t7 || 0) !== 0 || (l.troops.t8 || 0) !== 0);
      src = src.map(l => { const t = { ...l.troops }; for (const u of ['t7', 't8']) { if (t[u] === WV_ALL || (t[u] || 0) > WV_SIEGE_LATER) t[u] = WV_SIEGE_LATER; } return { ...l, troops: t }; }).filter(l => Object.keys(l.troops).length);
      if (had) { siegeCut = true; actLog(`KAMPANIJA ${p.x}|${p.y}: ${cyc + 1}. ciklas – taranų ir katapultų ne daugiau kaip ${WV_SIEGE_LATER} bangoje (katapultos – į Rezidenciją)`, 'b'); }
    }   // v22.15: vėlesni ciklai – kitos bangos (pvz. be taranų/katapultų)
    const base = p.mid != null ? p.mid : WAVE_MID; let mid = base; const offs = src.map(l => l.off || 0), jo = {};
    if (lp.jitter !== false) {
      const dist = [...new Set(offs)].sort((a, b) => a - b), gap = dist.length > 1 ? Math.min(...dist.slice(1).map((v, i) => v - dist[i])) : 0, j = Math.floor(gap / 3);
      dist.forEach(v => { jo[v] = j >= 2 ? Math.round((Math.random() * 2 - 1) * j) : 0; });
      const lo = Math.min(...offs.map(o => o + jo[o])), hi = Math.max(...offs.map(o => o + jo[o])), a = 20 - lo, b2 = 950 - hi;
      mid = a <= b2 ? Math.round(a + Math.random() * (b2 - a)) : base;
    }
    return { id: 'w' + now + Math.floor(Math.random() * 1000), st: 'laukia', auto: true, autoUntil: now + (lp.waitH || 12) * 3600000, created: now, x: p.x, y: p.y, type: p.type, cat1: siegeCut && (!p.cat1 || p.cat1 === 99) ? 25 : p.cat1, cat2: siegeCut ? 0 : p.cat2, cat1o: p.cat1o != null ? p.cat1o : p.cat1, cat2o: p.cat2o != null ? p.cat2o : p.cat2, ...(p.legs2 && p.legs2.length ? { legs2: p.legs2 } : {}), mid, hold: p.hold, loop: { ...lp }, cyc: cyc + 1, miss: (p.miss || 0) + (missed ? 1 : 0), T: null,
      legs: src.map(l => ({ did: l.did, name: l.name, troops: { ...l.troops }, off: Math.max(0, (l.off || 0) + (jo[l.off || 0] || 0)), dur: l.dur })) };
  }
  // v21.97: „KAI TIK KARIAI NAMIE“ – skriptas pats laukia (ir naktį, ir per pauzes), kol visų bangų kariai bus namie, ir tik tada suplanuoja siuntimą. Niekada nesiunčia dalies bangų.
  async function waveAvail(did) {
    const r = await fetch(`/build.php?newdid=${did}&gid=16&tt=2`, { credentials: 'include' });
    const d = new DOMParser().parseFromString(await r.text(), 'text/html');
    if (/\/\/lobby\./.test(r.url || '') || d.querySelector('input[type=password]') || !d.getElementById('sidebarBoxVillageList') && !d.querySelector('form input[name^="troop"]')) throw new Error('ATSIJUNGTA');   // v22.01: išmesta iš žaidimo
    const fm = [...d.querySelectorAll('form')].find(f => f.querySelector('input[name^="troop"]'));
    if (!fm) throw new Error('siuntimo formos nėra (nėra Susirinkimo vietos?)');
    const av = {};
    for (let k = 1; k <= 11; k++) { const u = 't' + k, inp = fm.querySelector(`input[name="troop[${u}]"]`); av[u] = inp && !inp.disabled ? parseInt(clean((inp.closest('td') || inp.parentElement).textContent).replace(/[^\d]/g, ''), 10) || 0 : 0; }
    return av;
  }
  async function waveCheckAll(p) {                          // trūkstamų karių sąrašas (sumuojama pagal kaimą – kelios bangos iš to paties kaimo); tuščias = viskas namie
    const byV = {}, nm = {}; for (const l of p.legs) { if (l.sent || l.firing) continue; /* v22.20: jau išsiųstos bangos kariai nebe namie – netikrinam */ const o = byV[l.did] = byV[l.did] || {}; nm[l.did] = l.name || l.did; for (const [u, n] of Object.entries(l.troops)) o[u] = (o[u] || 0) + (n === WV_ALL ? 1 : n); }   // v22.30: ALL – reikia bent 1 (be fiksuotų)
    const lack = [];
    for (const [did, need] of Object.entries(byV)) {
      const av = await waveAvail(did);
      for (const [u, n] of Object.entries(need)) if ((av[u] || 0) < n) lack.push(`${nm[did]}: ${WAVE_U[u]} ${av[u] || 0}/${n}`);
    }
    return lack;
  }
  let waveAutoBusy = false;
  async function waveAutoTick() {
    if (waveAutoBusy || waveRunning) return;
    const w0 = wavesGet().filter(p => p.st === 'laukia'); if (!w0.length) return;
    const now = Date.now(); if (now < (GM_getValue('waveAutoNext', 0) || 0)) return;
    GM_setValue('waveAutoNext', now + rand(150, 240) * 1000);
    waveAutoBusy = true;
    try {
      for (const p0 of w0) {
        const upd = fn => { const a = wavesGet(), q = a.find(x => x.id === p0.id); if (q && q.st === 'laukia') { fn(q); wavesSet(a); return true; } return false; };
        if (Date.now() > p0.autoUntil) { upd(q => { q.st = 'nepavyko'; q.note = 'nesulaukta karių iki ' + hms(q.autoUntil); }); actLog(`BANGOS ${p0.x}|${p0.y}: nesulaukta visų karių iki ${hms(p0.autoUntil)} – atšaukta`, 'w'); continue; }
        if (p0.loop && p0.loop.on && waveConquered(p0)) { upd(q => { q.st = 'atšaukta'; q.note = 'kaimas užimtas'; }); actLog(`KAMPANIJA ${p0.x}|${p0.y}: kaimas JAU TAVO – kampanija baigta`, 'b'); continue; }
        let lack; try { lack = await waveCheckAll(p0); GM_setValue('waveErrN', 0); } catch (e) {
          lack = ['klaida: ' + e.message];
          const n = (GM_getValue('waveErrN', 0) || 0) + 1; GM_setValue('waveErrN', n);
          if (/ATSIJUNGTA|fetch|network/i.test(e.message) && n >= 2) {          // v22.01: 2 kartus iš eilės žaidimas nepasiekiamas – perkraunam puslapį; jei išmesta, lobby puslapyje skriptas pats paspaus „Žaisti dabar“
            GM_setValue('waveErrN', 0); actLog('BANGOS: žaidimas nepasiekiamas (išmesta iš žaidimo?) – perkraunu puslapį, kad prisijungčiau iš naujo', 'w');
            setTimeout(() => location.reload(), 1500); return;
          }
        }
        if (lack.length) { upd(q => { q.note = 'laukiu karių: ' + lack.join('; ').slice(0, 160); q.chk = Date.now(); }); continue; }
        const durs = []; let err = null;
        try { await waveResolve(p0); } catch (e) {}                         // v22.30: ALL → skaičius (lėčiausias vienetas lemia kelionę)
        for (const l of p0.legs) { try { durs.push((await wavePrep(p0, l)).dur); } catch (e) { err = `${l.name || l.did}: ${e.message}`; break; } }
        if (err) { upd(q => { q.note = 'laukiu: ' + err.slice(0, 160); q.chk = Date.now(); }); continue; }
        const mx = Math.max(...durs), T = Math.ceil((Date.now() + mx * 1000 + (WAVE_LEAD + 45) * 1000) / 1000) * 1000;
        if (upd(q => { q.wasAuto = true; q.T = T; q.st = 'planuota'; q.auto = false; q.note = ''; q.legs.forEach((l, i) => { l.dur = durs[i]; l.err = null; l.sent = false; l.firing = false; }); })) actLog(`BANGOS ${p0.x}|${p0.y}${p0.loop && p0.loop.on ? ` (kampanija ${p0.cyc || 1}. ciklas)` : ''}: kariai namie – siuntimas suplanuotas, nusileidimas ${hms(T)}`, 'b');
      }
    } catch (e) {} finally { try { await fetch(`/dorf1.php?newdid=${DID}`, { credentials: 'include' }); } catch (e) {} waveAutoBusy = false; }
  }
  // v22.28: „kai visi kariai namie“ planas, kuriam NIEKAS dar neišsiųsta, bet nespėta (puslapis perkrautas / naršyta ranka / skirtukas miegojo) –
  //         nusileidimo laikas buvo parinktas automatiškai, todėl jis NEŽLUGDOMAS, o grąžinamas į „laukia“ ir perplanuojamas iš naujo (iki 5 kartų)
  function waveReplan(q, why) {
    if (!q || !q.wasAuto || q.st === 'atšaukta' || q.legs.some(l => l.sent || l.firing) || (q.replan || 0) >= 5) return false;
    q.replan = (q.replan || 0) + 1; q.st = 'laukia'; q.auto = true; q.T = null; q.note = 'perplanuojama: ' + why;
    q.autoUntil = Math.max(q.autoUntil || 0, Date.now() + 2 * 3600000);
    q.legs.forEach(l => { l.err = null; l.sent = false; l.firing = false; });
    GM_setValue('waveAutoNext', Date.now() + 20000);
    return true;
  }
  async function waveRun(pid) {
    if (waveRunning) return; waveRunning = true; wvAwake(true);
    const lockId = Math.random().toString(36).slice(2), lock = () => GM_setValue('waveLock', JSON.stringify({ id: lockId, ts: Date.now() }));
    const hb = setInterval(lock, 1000); lock();
    const leave = e => { e.preventDefault(); e.returnValue = 'Siunčiamos bangos – išėjus iš puslapio jos nutrūks'; return e.returnValue; };   // v23.15: atsitiktinis paspaudimas nebenutraukia bangų (naršyklė paklaus)
    window.addEventListener('beforeunload', leave);
    const upd = fn => { const a = wavesGet(), p = a.find(x => x.id === pid); if (p) { fn(p); wavesSet(a); } return p; };
    try {
      let p = wavesGet().find(x => x.id === pid); if (!p) return;
      upd(q => { q.st = 'vykdoma'; });
      actLog(`BANGOS: ruošiuosi → ${p.x}|${p.y} (${WAVE_T[p.type] || p.type}), nusileidimas ${hms(p.T)}`, 'b');
      if (document.hidden) actLog('BANGOS: skirtukas fone – laikmačiai gali vėluoti; palik šį langą priekyje', 'w');
      await waveSync(); actLog(`BANGOS: laikrodis sinchronizuotas (serverio nuokrypis ${wvOff} ms)`);
      if (p.loop && p.loop.on && waveConquered(p)) { actLog(`KAMPANIJA ${p.x}|${p.y}: kaimas JAU TAVO – kampanija baigta`, 'b'); upd(q => { q.st = 'atšaukta'; q.note = 'kaimas užimtas'; }); return; }
      {                                                         // v21.97: iš anksto patikrinam VISUS būrius (nieko nesiunčiant) – jei kurio trūksta, nesiunčiam nė vieno
        let bad = []; try { bad = await waveCheckAll(p); } catch (e) { bad = ['klaida: ' + e.message]; }
        const anySent = p.legs.some(l => l.sent || l.firing);   // v22.20: ciklas gali būti pratęsiamas po proceso nutrūkimo (puslapis perkrautas) – tada jau išsiųstų bangų netikrinam ir nesiunčiam iš naujo
        if (!bad.length && p.legs.some(l => !l.sent && !l.firing && Object.values(l.troops || {}).includes(WV_ALL))) {   // v22.30: ALL → konkretus skaičius dabar
          try { await waveResolve(p); upd(q => { q.legs.forEach((l, i) => { const s = p.legs[i]; if (s && !l.sent && !l.firing) { if (s.rt) l.rt = s.rt; else delete l.rt; } }); });
            actLog(`BANGOS ${p.x}|${p.y}: ALL → ${p.legs.filter(l => l.rt && Object.values(l.troops).includes(WV_ALL)).map(l => `${l.name || l.did}: ${Object.entries(l.troops).filter(([, n]) => n === WV_ALL).map(([u]) => (l.rt[u] || 0) + ' ' + (WAVE_U[u] || u)).join(', ')}`).join(' | ')}`, 'b');
          } catch (e) { bad.push('ALL: ' + e.message); }
        }
        { const live = p.legs.filter(l => !l.sent && !l.firing && l.dur != null), t1 = live.length ? Math.min(...live.map(l => waveSendAt(p, l))) : 0;   // v23.30: pilnas patikrinimas – tik jei laiko užtenka (po perkrovimo – ne)
          if (!bad.length && !anySent && t1 - wvNow() > (30 + 2.5 * live.length) * 1000) for (const l of live) { try { await wavePrepR(p, l); } catch (e) { bad.push(`${l.name || l.did}: ${e.message}`); } } }
        if (bad.length && anySent) { actLog(`BANGOS ${p.x}|${p.y}: dalis bangų jau išsiųsta, o likusioms trūksta (${bad.join('; ')}) – siunčiu, ką galiu`, 'w'); bad = []; }
        if (bad.length) {
          if (p.loop && p.loop.on) { actLog(`BANGOS ${p.x}|${p.y}: kariai dar ne visi namie (${bad.join('; ')}) – nesiunčiu, laukiu`, 'w'); upd(q => { q.st = 'laukia'; q.auto = true; q.T = null; q.autoUntil = Date.now() + ((q.loop && q.loop.waitH) || 12) * 3600000; q.note = 'laukiu karių: ' + bad.join('; ').slice(0, 160); q.legs.forEach(l => { l.err = null; }); }); return; }
          actLog(`BANGOS ${p.x}|${p.y}: NEVYKDOMA – ${bad.join('; ')} (nieko nesiųsta)`, 'w'); upd(q => { q.st = 'nepavyko'; q.note = 'trūksta karių, nieko nesiųsta: ' + bad.join('; ').slice(0, 160); }); return;
        }
      }
      { let inf = []; upd(q => { const r = waveStagger(q, q.legs); r.out.forEach(o => { o.l.off = (o.l.off || 0) + o.d; }); inf = r.info; });
        if (inf.length) actLog(`BANGOS ${p.x}|${p.y}: kaimų grupės išskaidytos laike (kad spėtų paruošti): ${inf.join(', ')}`, 'b'); }
      for (let guard = 0; guard < 200; guard++) {
        p = wavesGet().find(x => x.id === pid); if (!p || p.st === 'atšaukta') break;
        { let inf = []; upd(q => { const r = waveRescue(q, q.legs); r.out.forEach(o => { if (o.err) o.l.err = o.err; else { o.l.off = (o.l.off || 0) + o.d; o.l.shiftTot = (o.l.shiftTot || 0) + o.d; } }); inf = r.info; });
          if (inf.length) { actLog(`BANGOS ${p.x}|${p.y}: vėluojančios grupės perkeltos: ${inf.join(', ')}`, 'w'); p = wavesGet().find(x => x.id === pid); if (!p) break; } }
        const todo = p.legs.map((l, i) => ({ l, i })).filter(o => !o.l.sent && !o.l.firing && !o.l.err).sort((a, b) => waveSendAt(p, a.l) - waveSendAt(p, b.l));
        if (!todo.length) break;
        const at0 = waveSendAt(p, todo[0].l), grp = wvTrain(todo.map(o => ({ o, t: waveSendAt(p, o.l) }))).map(z => z.o), prep = {}, late = new Set();
        await waveWaitUntil(at0 - Math.min(WAVE_LEAD - 10, Math.max(WAVE_PREP, grp.length * 1.5 + 10)) * 1000);   // v23.15: daug bangų vienu metu – ruošiam anksčiau
        for (const o of grp) {                              // artimiausios bangos paruošiamos iš anksto, kad galėtų išeiti tuo pačiu metu
          if (late.has(wvTk(p, o.l))) continue;
          { const fr = (wavesGet().find(x => x.id === pid) || p).legs; if (waveClearBad(p, fr, fr[o.i])) { upd(q => { q.legs[o.i].err = 'atšaukta – valymo banga neišėjo'; }); actLog(`BANGOS: ${o.l.name || o.l.did} – NESIUNČIU: tos atakos valymo banga neišėjo`, 'w'); continue; } }
          try {
            const pr = await wavePrepR(p, o.l);
            if (pr.dur !== o.l.dur) { actLog(`BANGOS: ${o.l.name || o.l.did} kelionė pasikeitė ${fmtDur(o.l.dur)} → ${fmtDur(pr.dur)} – laikas perskaičiuotas`, 'w'); upd(q => { q.legs[o.i].dur = pr.dur; }); o.l.dur = pr.dur; }
            if (waveSendAt(p, o.l) - wvNow() < 1500) { late.add(wvTk(p, o.l)); continue; }   // v23.30: nespėta – visa kaimo grupė bus perkelta (ne prarasta)
            prep[o.i] = pr;
          } catch (e) { actLog(`BANGOS: ${o.l.name || o.l.did} – KLAIDA: ${e.message}`, 'w'); upd(q => { q.legs[o.i].err = e.message; }); }
        }
        if (late.size) {
          grp.forEach(o => { if (late.has(wvTk(p, o.l))) delete prep[o.i]; });
          let inf = []; upd(q => { const r = waveRescue(q, q.legs, late); r.out.forEach(o => { if (o.err) o.l.err = o.err; else { o.l.off = (o.l.off || 0) + o.d; o.l.shiftTot = (o.l.shiftTot || 0) + o.d; } }); inf = r.info; });
          actLog(`BANGOS ${p.x}|${p.y}: nespėta paruošti – grupės perkeltos vėliau: ${inf.join(', ')}`, 'w');
        }
        const fires = [];
        for (const o of grp.filter(o => prep[o.i]).sort((a, b) => waveSendAt(p, a.l) - waveSendAt(p, b.l))) {
          const at = waveSendAt(p, o.l);
          await waveWaitUntil(at);
          { const fr = (wavesGet().find(x => x.id === pid) || p).legs; if (waveClearBad(p, fr, fr[o.i])) { upd(q => { q.legs[o.i].err = 'atšaukta – valymo banga neišėjo'; }); actLog(`BANGOS: ${o.l.name || o.l.did} – NESIUNČIU: valymo banga neišėjo`, 'w'); continue; } }
          const t = wvNow();
          upd(q => { q.legs[o.i].firing = true; });
          fires.push(waveFire(prep[o.i]).then(res => {
            upd(q => { q.legs[o.i].sent = res.ok; q.legs[o.i].firing = false; q.legs[o.i].sentAt = t; q.legs[o.i].res = res.status; if (!res.ok) q.legs[o.i].err = 'serveris neprimė (' + res.status + ')'; });
            actLog(`BANGOS: ${o.l.name || o.l.did} ${res.ok ? 'IŠSIŲSTA' : 'NEPAVYKO'} ${hms(t)}.${String(Math.floor(t) % 1000).padStart(3, '0')} (planuota ${hms(at)}.${String(Math.floor(at) % 1000).padStart(3, '0')}), nusileis ${hms(t + o.l.dur * 1000)}`, res.ok ? 'b' : 'w');
          }).catch(e => { upd(q => { q.legs[o.i].err = 'tinklo klaida: ' + e.message; q.legs[o.i].firing = false; }); actLog(`BANGOS: ${o.l.name || o.l.did} – tinklo klaida ${e.message}`, 'w'); }));
        }
        await Promise.all(fires);
      }
      { let rp = false; upd(q => { if (!q.legs.some(l => l.sent || l.firing) && q.legs.some(l => l.err) && q.st !== 'atšaukta') rp = waveReplan(q, 'nespėta išsiųsti (' + ((q.legs.find(l => l.err) || {}).err || '') + ')'); });
        if (rp) { actLog(`BANGOS ${p.x}|${p.y}: nespėta išsiųsti, bet nieko neišsiųsta – PERPLANUOJU (kai kariai namie – naujas nusileidimo laikas). Bangos lange nenaršyk šiame skirtuke!`, 'w'); return; } }
      const fin = upd(q => { const ok = q.legs.filter(l => l.sent).length; q.st = q.st === 'atšaukta' ? 'atšaukta' : (ok === q.legs.length ? 'išsiųsta' : ok ? 'dalinė' : 'nepavyko'); });
      if (fin) actLog(`BANGOS: baigta – ${fin.st} (${fin.legs.filter(l => l.sent).length}/${fin.legs.length})`, 'b');
      if (fin && fin.loop && fin.loop.on && fin.st === 'išsiųsta') {
        const np = waveMakeNext(fin, false);
        if (np) { const a = wavesGet(); a.push(np); wavesSet(a); actLog(`KAMPANIJA ${fin.x}|${fin.y}: ${np.cyc}. ciklas – laukiu, kol kariai grįš namie (iki ${hms(np.autoUntil)}), tada išsiųsiu iš naujo`, 'b'); }
      } else if (fin && fin.loop && fin.loop.on && fin.st !== 'atšaukta') actLog(`KAMPANIJA ${fin.x}|${fin.y}: ciklas ${fin.st} – kampanija sustabdyta`, 'w');
      try { await fetch(`/dorf1.php?newdid=${DID}`, { credentials: 'include' }); } catch (e) {}      // grąžinam aktyvų kaimą
    } catch (e) {
      actLog('BANGOS: KLAIDA – ' + e.message, 'w'); upd(q => { q.st = 'nepavyko'; q.note = e.message; });
    } finally { clearInterval(hb); window.removeEventListener('beforeunload', leave); GM_setValue('waveLock', ''); waveRunning = false; }
  }
  // v23.15: KELI PLANAI VIENU METU. Anksčiau variklis vykdė planus po vieną – jei kelių planų siuntimo langai persidengdavo (pvz. 5 atskiri planai į
  //  skirtingus kaimus tam pačiam laikui), antrasis laukdavo, kol baigsis pirmasis, ir jo bangos gaudavo „per vėlu – siuntimo laikas jau praėjo“.
  //  Dabar persidengiantys planai sujungiami į vieną eilę: visos bangos ruošiamos ir siunčiamos pagal savo laiką, rezultatai rašomi į savo planą.
  async function waveRunMulti(pids) {
    if (waveRunning) return; waveRunning = true; wvAwake(true);
    const lockId = Math.random().toString(36).slice(2), lock = () => GM_setValue('waveLock', JSON.stringify({ id: lockId, ts: Date.now() }));
    const hb = setInterval(lock, 1000); lock();
    const leave = e => { e.preventDefault(); e.returnValue = 'Siunčiamos bangos – išėjus iš puslapio jos nutrūks'; return e.returnValue; };   // v23.15: atsitiktinis paspaudimas nebenutraukia bangų (naršyklė paklaus)
    window.addEventListener('beforeunload', leave);
    const build = () => { const a = wavesGet(), legs = [];
      for (const pid of pids) { const p = a.find(x => x.id === pid); if (!p || p.st === 'atšaukta') continue;
        p.legs.forEach((l, i) => legs.push({ ...l, x: l.x != null ? l.x : p.x, y: l.y != null ? l.y : p.y, type: l.type || p.type, cat1: l.cat1 != null ? l.cat1 : p.cat1, cat2: l.cat2 != null ? l.cat2 : p.cat2, off: p.T + (p.mid != null ? p.mid : WAVE_MID) + (l.off || 0), _pid: pid, _i: i })); }
      return { id: 'merge', T: 0, mid: 0, type: 3, legs }; };
    const updLeg = (L, fn) => { const a = wavesGet(), p = a.find(x => x.id === L._pid); if (p && p.legs[L._i]) { fn(p.legs[L._i]); wavesSet(a); } fn(L); };
    const updPlans = fn => { const a = wavesGet(); for (const p of a) if (pids.includes(p.id)) fn(p); wavesSet(a); };
    try {
      updPlans(q => { if (q.st !== 'atšaukta') q.st = 'vykdoma'; });
      let V = build();
      actLog(`BANGOS: ${pids.length} planai sujungti į vieną eilę (${V.legs.length} bangų) – siunčiu pagal kiekvienos laiką`, 'b');
      await waveSync();
      let bad = []; try { bad = await waveCheckAll(V); } catch (e) { bad = ['klaida: ' + e.message]; }
      const anySent = V.legs.some(l => l.sent || l.firing);
      if (!bad.length && V.legs.some(l => !l.sent && !l.firing && Object.values(l.troops || {}).includes(WV_ALL))) {
        try { await waveResolve(V); for (const L of V.legs) if (L.rt && !L.sent && !L.firing) { const rt = L.rt; updLeg(L, l => { l.rt = rt; }); } } catch (e) { bad.push('ALL: ' + e.message); }
      }
      if (bad.length && anySent) { actLog(`BANGOS: dalis bangų jau išsiųsta, likusioms trūksta (${bad.join('; ')}) – siunčiu, ką galiu`, 'w'); bad = []; }
      if (bad.length) { actLog(`BANGOS: NEVYKDOMA – ${bad.join('; ')} (nieko nesiųsta)`, 'w'); updPlans(q => { if (q.st !== 'atšaukta') { q.st = 'nepavyko'; q.note = 'trūksta karių, nieko nesiųsta: ' + bad.join('; ').slice(0, 160); } }); return; }
      { V = build(); const r = waveStagger(V, V.legs); r.out.forEach(o => { const d = o.d; updLeg(o.l, l => { l.off = (l.off || 0) + d; }); });
        if (r.info.length) actLog(`BANGOS: kaimų grupės išskaidytos laike (kad spėtų paruošti): ${r.info.join(', ')}`, 'b'); }
      for (let guard = 0; guard < 600; guard++) {
        V = build();
        { const r = waveRescue(V, V.legs); r.out.forEach(o => { const d = o.d, er = o.err; updLeg(o.l, l => { if (er) l.err = er; else { l.off = (l.off || 0) + d; l.shiftTot = (l.shiftTot || 0) + d; } }); });
          if (r.info.length) { actLog(`BANGOS: vėluojančios grupės perkeltos: ${r.info.join(', ')}`, 'w'); V = build(); } }
        const todo = V.legs.filter(l => !l.sent && !l.firing && !l.err && l.dur != null).sort((a, b) => waveSendAt(V, a) - waveSendAt(V, b));
        if (!todo.length) break;
        const at0 = waveSendAt(V, todo[0]), grp = wvTrain(todo.map(o => ({ o, t: waveSendAt(V, o) }))).map(z => z.o), prep = new Map(), late = new Set();
        await waveWaitUntil(at0 - Math.min(WAVE_LEAD - 10, Math.max(WAVE_PREP, grp.length * 1.5 + 10)) * 1000);
        for (const L of grp) {
          if (late.has(wvTk(V, L))) continue;
          if (waveClearBad(V, V.legs, L)) { updLeg(L, l => { l.err = 'atšaukta – valymo banga neišėjo'; }); actLog(`BANGOS: ${L.name || L.did} – NESIUNČIU: tos atakos valymo banga neišėjo`, 'w'); continue; }
          try {
            const pr = await wavePrepR(V, L);
            if (pr.dur !== L.dur) { actLog(`BANGOS: ${L.name || L.did} kelionė ${fmtDur(L.dur)} → ${fmtDur(pr.dur)} – laikas perskaičiuotas`, 'w'); const d = pr.dur; updLeg(L, l => { l.dur = d; }); }
            if (waveSendAt(V, L) - wvNow() < 1500) { late.add(wvTk(V, L)); continue; }
            prep.set(L, pr);
          } catch (e) { actLog(`BANGOS: ${L.name || L.did} – KLAIDA: ${e.message}`, 'w'); const m = e.message; updLeg(L, l => { l.err = m; }); }
        }
        if (late.size) {
          grp.forEach(L => { if (late.has(wvTk(V, L))) prep.delete(L); });
          const r = waveRescue(V, V.legs, late); r.out.forEach(o => { const d = o.d, er = o.err; updLeg(o.l, l => { if (er) l.err = er; else { l.off = (l.off || 0) + d; l.shiftTot = (l.shiftTot || 0) + d; } }); });
          actLog(`BANGOS: nespėta paruošti – grupės perkeltos vėliau: ${r.info.join(', ')}`, 'w');
        }
        const fires = [];
        for (const L of grp.filter(l => prep.has(l)).sort((a, b) => waveSendAt(V, a) - waveSendAt(V, b))) {
          const at = waveSendAt(V, L);
          await waveWaitUntil(at);
          if (waveClearBad(V, V.legs, L)) { updLeg(L, l => { l.err = 'atšaukta – valymo banga neišėjo'; }); actLog(`BANGOS: ${L.name || L.did} – NESIUNČIU: valymo banga neišėjo`, 'w'); continue; }
          const t = wvNow();
          updLeg(L, l => { l.firing = true; });
          fires.push(waveFire(prep.get(L)).then(res => {
            updLeg(L, l => { l.sent = res.ok; l.firing = false; l.sentAt = t; l.res = res.status; if (!res.ok) l.err = 'serveris nepriėmė (' + res.status + ')'; });
            actLog(`BANGOS: ${L.name || L.did} ${res.ok ? 'IŠSIŲSTA' : 'NEPAVYKO'} ${hms(t)}.${String(Math.floor(t) % 1000).padStart(3, '0')} (planuota ${hms(at)}.${String(Math.floor(at) % 1000).padStart(3, '0')})`, res.ok ? 'b' : 'w');
          }).catch(e => { updLeg(L, l => { l.err = 'tinklo klaida: ' + e.message; l.firing = false; }); actLog(`BANGOS: ${L.name || L.did} – tinklo klaida ${e.message}`, 'w'); }));
        }
        await Promise.all(fires);
      }
      const done = [];
      updPlans(q => { if (q.st === 'atšaukta') return; const ok = q.legs.filter(l => l.sent).length; q.st = ok === q.legs.length ? 'išsiųsta' : ok ? 'dalinė' : 'nepavyko'; done.push({ ...q }); });
      for (const fin of done) {
        actLog(`BANGOS ${fin.x}|${fin.y}: ${fin.st} (${fin.legs.filter(l => l.sent).length}/${fin.legs.length})`, 'b');
        if (fin.loop && fin.loop.on && fin.st === 'išsiųsta') { const np = waveMakeNext(fin, false); if (np) { const a = wavesGet(); a.push(np); wavesSet(a); actLog(`KAMPANIJA ${fin.x}|${fin.y}: ${np.cyc}. ciklas – laukiu, kol kariai grįš`, 'b'); } }
      }
      try { await fetch(`/dorf1.php?newdid=${DID}`, { credentials: 'include' }); } catch (e) {}
    } catch (e) {
      actLog('BANGOS: KLAIDA – ' + e.message, 'w'); updPlans(q => { if (q.st === 'vykdoma') { q.st = 'nepavyko'; q.note = e.message; } });
    } finally { clearInterval(hb); window.removeEventListener('beforeunload', leave); GM_setValue('waveLock', ''); waveRunning = false; }
  }
  function waveWarn() {                                                    // v22.28: bangos lange – ryškus įspėjimas NENARŠYTI (kiekvienas puslapio perkrovimas nutraukia ruošimą)
    try {
      const now = Date.now(); let best = null;
      for (const p of wavesGet()) { if (p.st !== 'planuota' && p.st !== 'vykdoma') continue; const w = waveWindow(p); if (w && now >= w[0] - 60000 && now <= w[1]) { const nx = p.legs.filter(l => !l.sent && !l.firing && !l.err).map(l => waveSendAt(p, l)).sort((a, b) => a - b)[0]; if (nx && (!best || nx < best)) best = nx; } }
      let el = document.getElementById('abWvWarn');
      if (!best) { if (el) el.remove(); return; }
      if (!el) { el = document.createElement('div'); el.id = 'abWvWarn'; el.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2147483647;background:#c00;color:#fff;font:bold 15px sans-serif;text-align:center;padding:8px;pointer-events:none'; document.body.appendChild(el); }
      const s = Math.max(0, Math.round((best - now) / 1000));
      el.textContent = `⚠ BANGA išeis po ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} – NESPAUSK NIEKO ŠIAME SKIRTUKE ir jo neuždaryk, kol išsiųs (perkrovimas nutraukia ruošimą)`;
    } catch (e) {}
  }
  function waveTick() {
    try {
      waveWarn();
      if (waveRunning) return;
      { const now0 = Date.now(); wvAwake(wavesLive().some(p => { const w = waveWindow(p); return w && w[0] - now0 < 20 * 60000 && now0 <= w[1]; })); }   // v23.30: 20 min. prieš bangas – Web Lock (prieš skirtuko užšaldymą)
      waveAutoTick();
      const now = Date.now(); let lk = null; try { lk = JSON.parse(GM_getValue('waveLock', '')); } catch (e) {}
      if (lk && now - lk.ts < 4000) return;                  // kitas skirtukas jau vykdo
      const a = wavesGet(), adds = []; let ch = false;
      for (const p of a) {
        if (p.st !== 'planuota' && p.st !== 'vykdoma') continue;
        const w = waveWindow(p);
        if (!w) { if (p.st === 'planuota') { p.st = 'praleista'; ch = true; } continue; }
        if (now > w[1]) {
          if (!(p.loop && p.loop.on) && waveReplan(p, 'praleistas siuntimo langas')) { ch = true; actLog(`BANGOS ${p.x}|${p.y}: siuntimo langas praleistas (skirtukas miegojo / puslapis perkrautas) – perplanuoju`, 'w'); continue; }
          const was = p.st; p.st = 'praleista'; ch = true;
          if (was === 'planuota' && p.loop && p.loop.on && !p.legs.some(l => l.sent || l.firing) && (p.miss || 0) < 3 && !waveConquered(p)) {   // ciklas praleistas (skirtukas miegojo?) – perplanuojam
            const np = waveMakeNext(p, true); if (np) { adds.push(np); actLog(`KAMPANIJA ${p.x}|${p.y}: ${p.cyc || 1}. ciklas PRALEISTAS (skirtukas miegojo / skriptas stovėjo) – perplanuota – laukiu, kol kariai bus namie`, 'w'); }
          }
          continue;
        }
        if (now >= w[0]) {
          if (ch) { a.push(...adds); wavesSet(a); }
          // v23.15: kiti planai, kurių siuntimo langai persidengia su šiuo – vykdomi kartu (vienoje eilėje)
          const grp = [p]; let end = w[1], grow = true;
          while (grow) { grow = false; for (const q of wavesGet()) { if (grp.some(g => g.id === q.id) || (q.st !== 'planuota' && q.st !== 'vykdoma') || (q.loop && q.loop.on && q.legs.some(l => l.sent))) continue; const wq = waveWindow(q); if (wq && wq[0] <= end + WAVE_LEAD * 1000) { grp.push(q); end = Math.max(end, wq[1]); grow = true; } } }
          if (grp.length > 1) waveRunMulti(grp.map(g => g.id)); else waveRun(p.id);
          return;
        }
      }
      if (ch) { a.push(...adds); wavesSet(a); }
    } catch (e) {}
  }
  // ---- v23.15: OPERACIJA – vieno žaidėjo kaimai: fake (po N bangų) + tikros atakos, VISOS viename plane (vienas variklis, ta pati nusileidimo sekundė) ----
  // v23.15: ↻ KARTOTI – nepavykusį / praleistą / atšauktą planą paleisti iš naujo be perrašymo (jei dalis išsiųsta – kartojamos tik neišsiųstos bangos)
  async function waveRepeat(pid) {
    const p0 = wavesGet().find(x => x.id === pid); if (!p0) return;
    const ans = abPrompt('Naujas nusileidimo laikas:\n • HH:MM:SS (šiandien, jei jau praėjo – rytoj)\n • +min (pvz. +45)\n • auto – siųsti, kai visi kariai bus namie', '+60');
    if (ans == null) return;
    const legs = (p0.legs.some(l => l.sent) ? p0.legs.filter(l => !l.sent) : p0.legs).map(l => { const c = { ...l }; delete c.sent; delete c.err; delete c.firing; delete c.rt; delete c.sentAt; delete c.res; return c; });
    if (!legs.length) return abAlert('Nėra ką kartoti – visos bangos išsiųstos.');
    const now = Date.now(), np = { ...p0, id: 'w' + now + Math.floor(Math.random() * 1000), created: now, legs, note: 'pakartota iš ' + p0.id, miss: 0 };
    if (/^\s*auto\s*$/i.test(ans)) { np.st = 'laukia'; np.auto = true; np.T = null; np.autoUntil = now + (p0.waitH || 12) * 3600000; }
    else {
      let T = null; const m = ans.match(/^\s*\+\s*(\d+(?:[.,]\d+)?)\s*$/), h = ans.match(/^\s*(\d{1,2}):(\d{2})(?::(\d{2}))?\s*$/);
      if (m) T = now + parseFloat(m[1].replace(',', '.')) * 60000;
      else if (h) { const d = new Date(); d.setHours(+h[1], +h[2], +(h[3] || 0), 0); if (d.getTime() < now) d.setDate(d.getDate() + 1); T = d.getTime(); }
      if (!T) return abAlert('Neatpažintas laikas: ' + ans);
      np.st = 'planuota'; np.auto = false; np.T = Math.floor(T / 1000) * 1000;
      for (const l of np.legs) if (l.dur == null) { try { l.dur = (await wavePrep(np, l)).dur; } catch (e) { return abAlert(`${l.name || l.did}: ${e.message}`); } }
      const first = Math.min(...np.legs.map(l => waveSendAt(np, l)));
      if (first < now + (WAVE_LEAD + 30) * 1000) return abAlert(`Per anksti – pirma banga turėtų išeiti ${hms(first)}. Rinkis vėlesnį nusileidimą (bent ${fmtDur(Math.ceil((now + (WAVE_LEAD + 30) * 1000 - first) / 1000))} vėliau).`);
    }
    const a = wavesGet(); a.push(np); wavesSet(a);
    actLog(`BANGOS ${np.x}|${np.y}: pakartota (${legs.length} bangų) – ${np.auto ? 'siųsiu, kai kariai namie' : 'nusileidimas ' + hms(np.T)}`, 'b');
  }
  // ---- v23.20: FAKE DYDIS PAGAL TAIKINIO SUSIBŪRIMO VIETĄ. Jei atakoje karių MAŽIAU nei taikinio susibūrimo vietos lygis, gynėjas mato karių RŪŠIS (ne kiekį)
  // – fake išsiduoda. Lygio nesimato, todėl kiekvienam taikiniui pasirenkama: „Pagrindinis“ (susib. vieta 20 → 20 karių) arba „Paprastas“ (tavo nurodytas skaičius, pvz. 3),
  // arba „Kitas“ (tikslus skaičius). Numatyta: didžiausias žaidėjo kaimas – pagrindinis, kiti – paprasti.
  const opKind = (t, all) => t.kind || ((+t.pop || 0) >= Math.max(0, ...(all || []).map(q => +q.pop || 0)) ? 'main' : 'norm');
  function opFakeEst(t, all, ns) { const k = opKind(t, all); return k === 'main' ? 20 : k === 'num' ? (t.fs || 20) : Math.max(1, ns || 3); }
  // fake banga: šablonas (pvz. 1 katapulta, 1 taranas) + užpildas (pvz. legionieriai) iki taikinio dydžio
  function opFakeTroops(f, size) {
    const t = { ...(f.fu || {}) };
    if (f.fl) { const other = Object.entries(t).filter(([u, c]) => u !== f.fl && c > 0).reduce((a, [, c]) => a + c, 0); t[f.fl] = Math.max(t[f.fl] > 0 ? t[f.fl] : 0, Math.max(0, (size || 20) - other)); if (!t[f.fl]) delete t[f.fl]; }
    return t;
  }
  // v23.20: Operacijos ciklai – po kiekvieno ciklo (kai VISI kariai grįžta) tikra ataka eina į kitam ciklui pasirinktą kaimą, fake – į visus kitus operacijos kaimus
  function opMakeLegs(o, rx, ry) {
    const legs = [], src = o.fake.src || [], n = o.fake.n || 1, gap = o.fake.gap || 0; let k = 0;
    const rt = o.tg.find(t => t.x === rx && t.y === ry) || { x: rx, y: ry, name: rx + '|' + ry };
    if (src.length) for (const t of o.tg) { if (t.x === rx && t.y === ry) continue;
      for (let i = 0; i < n; i++) { const v = src[k++ % src.length]; legs.push({ did: String(v.did), name: `${v.name} → ${t.name} (fake ${i + 1})`, troops: opFakeTroops(o.fake, t.fs), off: Math.round(i * gap * 1000), x: t.x, y: t.y, type: 3, cat1: 99, cat2: 0, fake: true }); } }
    o.real.forEach((l, j) => legs.push({ did: String(l.did), name: `${l.vn || l.did} → ${rt.name} (${j + 1})`, troops: { ...l.troops }, off: l.off || j * 1000, x: rx, y: ry, type: 3, cat1: o.cat1 || 99, cat2: o.cat2 || 0 }));
    return legs;
  }
  // v23.21: OPERACIJOS PLANAS IŠ NUSTATYMŲ (be lango) – tą patį naudoja Operacijos langas, šablonai ir telefono forma
  function opBuild(c, vs, T) {
    const targets = c.tg || [], n = Math.max(1, Math.min(50, +c.n || 1)), gap = Math.max(0, +c.g || 0), fu = { ...(c.fu || {}) }, fl = c.fl || '', ns = Math.max(1, Math.min(200, Math.round(+c.ns || 3)));
    const srcIds = (c.src || vs.map(v => String(v.did))).map(String), src = vs.filter(v => srcIds.includes(String(v.did))), legs = [], cycL = c.cyl || [];
    const fakes = targets.filter(t => t.mode === 'fake'), reals = targets.filter(t => t.mode === 'real');
    if (!fakes.length && !reals.length) throw new Error('pažymėk bent vieną kaimą „Fake“ arba „TIKRA“');
    for (const t of [...fakes, ...reals]) if (isMyAlly(t)) throw new Error(`${t.x}|${t.y} („${t.player || '?'}“ [${t.ally || ''}]) – draugas / „nepulti“`);
    if (fakes.length && !Object.keys(fu).length && !fl) throw new Error('įrašyk, iš kokių karių sudaryta fake banga');
    const ncy = Math.max(1, Math.min(30, +c.cy || 1));
    if (ncy > 1 && !reals.length) throw new Error('ciklams reikia bent vieno „TIKRA“ kaimo');
    if ((fakes.length || ncy > 1) && !src.length) throw new Error('pažymėk kaimus, iš kurių siųsti fake');
    let k = 0;
    const fcfg = { fu, fl, n, gap, src: src.map(v => ({ did: String(v.did), name: v.name })) }, fsz = t => opFakeEst(t, targets, ns);
    for (const t of fakes) for (let i = 0; i < n; i++) { const v = src[k++ % src.length]; legs.push({ did: String(v.did), name: `${v.name} → ${t.name} (fake ${i + 1})`, troops: opFakeTroops(fcfg, fsz(t)), off: Math.round(i * gap * 1000), x: t.x, y: t.y, type: 3, cat1: 99, cat2: 0, fake: true, fs: fsz(t) }); }
    for (const t of reals) (t.legs || []).forEach((l, j) => { if (!Object.keys(l.u || {}).length) return; const v = vs.find(q => String(q.did) === String(l.did)) || {}; legs.push({ did: String(l.did), name: `${v.name || l.did} → ${t.name} (${j + 1})`, troops: { ...l.u }, off: j * 1000, x: t.x, y: t.y, type: 3, cat1: t.cat1 || 99, cat2: t.cat2 || 0 }); });
    if (!legs.length) throw new Error('nėra nė vienos bangos su kariais');
    const first = reals[0] || fakes[0];
    let cy = {};
    if (ncy > 1) {
      const r0 = reals[0], vn2 = d => (vs.find(v => String(v.did) === String(d)) || {}).name || d;
      const list = [...Array(ncy - 1)].map((_, i) => cycL[i] || (r0.x + '|' + r0.y));
      const opc = { list, tg: [...fakes, ...reals].map(t => ({ x: t.x, y: t.y, name: t.name || (t.x + '|' + t.y), fs: fsz(t) })), real: (r0.legs || []).filter(l => Object.keys(l.u || {}).length).map((l, j) => ({ did: String(l.did), vn: vn2(l.did), troops: { ...l.u }, off: j * 1000 })), cat1: r0.cat1 || 99, cat2: r0.cat2 || 0, fake: fcfg };
      cy = { opc, cyc: 1, loop: { on: true, max: ncy, waitH: Math.max(0.5, Math.min(72, +c.w || 12)), jitter: false, noSiege: false } };
    }
    return { id: 'w' + Date.now() + Math.floor(Math.random() * 1000), st: 'planuota', created: Date.now(), op: true, opName: c.p || 'operacija', x: first.x, y: first.y, type: 3, cat1: 99, cat2: 0,
      auto: false, T: Math.floor(T / 1000) * 1000, mid: Math.max(0, Math.min(999, c.ms != null && c.ms !== '' ? +c.ms : WAVE_MID)), hold: Math.max(0, c.h != null && c.h !== '' ? +c.h : WAVE_HOLD_H), legs, ...cy,
      cfg: JSON.parse(JSON.stringify(c)) };   // v23.34: formos kopija – kad planą būtų galima redaguoti
  }
  // v23.34: OPERACIJOS REDAGAVIMAS – laukiantis / suplanuotas planas grąžinamas į Operacijos formą; paspaudus „Suplanuoti“ senasis pakeičiamas naujuoju.
  function opCfgFromPlan(p) {
    if (p.cfg && (p.cfg.tg || []).length) return JSON.parse(JSON.stringify(p.cfg));
    const legs = p.legs || [], tk = l => (l.x != null ? l.x : p.x) + '|' + (l.y != null ? l.y : p.y), tg = [], by = {};
    for (const l of legs) { const k = tk(l); if (!by[k]) { const nm = (String(l.name || '').match(/→\s*(.*?)\s*\(/) || [])[1] || k; by[k] = { x: +k.split('|')[0], y: +k.split('|')[1], name: nm, mode: 'fake', legs: [] }; tg.push(by[k]); }
      if (!l.fake) { by[k].mode = 'real'; by[k].cat1 = l.cat1 || p.cat1 || 99; by[k].cat2 = l.cat2 || 0; by[k].legs.push({ did: String(l.did), u: { ...(l.troops || {}) } }); } else if (l.fs) { by[k].kind = 'num'; by[k].fs = l.fs; } }
    const fk = legs.filter(l => l.fake), f0 = fk[0], fu = {}; let fl = '';
    if (f0) { const e = Object.entries(f0.troops || {}).sort((a, b) => b[1] - a[1]); fl = e.length > 1 || (e[0] && e[0][1] > 1) ? e[0][0] : ''; for (const [u, n] of e) if (u !== fl) fu[u] = n; }
    const perT = {}; fk.forEach(l => { perT[tk(l)] = (perT[tk(l)] || 0) + 1; });
    const f2 = fk.find(l => (l.off || 0) > 0);
    return { when: p.auto ? 'auto' : 'fixed', w: p.waitH || (p.loop && p.loop.waitH) || 12, p: p.opName || '', xy: '', tg, fu, fl, n: Math.max(1, ...Object.values(perT), 1), g: f2 ? Math.round(f2.off / 1000) : 1, ns: 3,
      src: [...new Set(fk.map(l => String(l.did)))], cy: p.loop && p.loop.on ? p.loop.max || 1 : 1, cyl: (p.opc && p.opc.list) || [] };
  }
  function planEditBegin(id) {
    const p = wavesGet().find(q => q.id === id); if (!p) throw new Error('planas nerastas');
    if (!['laukia', 'planuota'].includes(p.st) || (p.legs || []).some(l => l.sent || l.firing)) throw new Error('šio plano redaguoti nebegalima (jau siunčiamas / išsiųstas)');
    if (p.op) { jset('opForm', opCfgFromPlan(p)); GM_setValue('opEditId', id); return 'op'; }
    GM_setValue('wvEditId', id); return 'wv';
  }
  function opEditFinish() {
    const id = GM_getValue('opEditId', ''); if (!id) return; GM_setValue('opEditId', '');
    const a = wavesGet(), o = a.find(q => q.id === id);
    if (o && ['laukia', 'planuota'].includes(o.st) && !(o.legs || []).some(l => l.sent || l.firing)) { wavesSet(a.filter(q => q.id !== id)); actLog(`OPERACIJA „${o.opName || ''}“: senasis planas pakeistas redaguotu`, 'w'); }
  }
  // „kai visi kariai namie“ planas (be kelionių skaičiavimo dabar – variklis pats paruoš, kai visi grįš) – telefonui ir šablonams
  function opLaunchAuto(c) {
    const p = opBuild(c, ownVillageList(), Date.now() + 48 * 3600000), waitH = Math.max(0.5, Math.min(72, +c.w || 12));
    Object.assign(p, { st: 'laukia', auto: true, T: null, waitH, autoUntil: Date.now() + waitH * 3600000 });
    const a = wavesGet(); a.push({ ...p, legs: p.legs.map(l => ({ ...l })) }); wavesSet(a); GM_setValue('waveAutoNext', 0); opEditFinish();
    actLog(`OPERACIJA „${p.opName}“: paruošta ${p.legs.length} bangų (${p.legs.filter(l => l.fake).length} fake) – siųsiu, kai visi kariai bus namie${p.opc ? `; ciklų ${p.loop.max}` : ''}`, 'b');
    const seen = new Set();
    return { p, fakes: p.legs.filter(l => l.fake && !seen.has(l.x + '|' + l.y) && seen.add(l.x + '|' + l.y)).map(l => `${l.x}|${l.y}: ${Object.entries(l.troops).map(([u, n]) => `${n} ${WAVE_U[u]}`).join(' + ')}`) };
  }
  const opTplGet = () => jget('opTpl', []) || [];
  function opTplSave(name, cfg) { const a = opTplGet().filter(t => t.name !== name); const t = { id: 't' + Date.now().toString(36), name, ts: Date.now(), cfg: JSON.parse(JSON.stringify(cfg)) }; a.push(t); jset('opTpl', a); return t; }
  const opTplList = () => opTplGet().map(t => ({ id: t.id, name: t.name, p: (t.cfg || {}).p || '', fk: ((t.cfg || {}).tg || []).filter(q => q.mode === 'fake').length, rl: ((t.cfg || {}).tg || []).filter(q => q.mode === 'real').length, cy: +(t.cfg || {}).cy || 1 }));
  function showOp() {
    const old = document.getElementById('abOp'); if (old) { old.remove(); return; }
    const vs = ownVillageList(), esc = x => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;'), pad = n => String(n).padStart(2, '0');
    const d0 = new Date(Date.now() + 60 * 60000), dflt = `${d0.getFullYear()}-${pad(d0.getMonth() + 1)}-${pad(d0.getDate())}T${pad(d0.getHours())}:${pad(d0.getMinutes())}:00`;
    const inp = 'padding:2px 4px;border:1px solid #999;border-radius:3px', opt = vs.map(v => `<option value="${v.did}">${esc(v.name)}</option>`).join('');
    const unitIn = (attr, vals = {}) => Object.entries(WAVE_U).filter(([u]) => u !== 't10').map(([u, n]) => `<label style="white-space:nowrap">${n} <input ${attr}="${u}" size="4" value="${vals[u] || ''}" placeholder="0" style="${inp}"></label>`).join(' ');
    const cats = '<option value="99">Atsitiktinai</option><option value="25">Rezidencija</option><option value="26">Valdovų rūmai</option><option value="10">Sandėlis</option><option value="11">Klėtis</option><option value="15">Gyv. pastatas</option><option value="19">Kareivinės</option><option value="20">Arklidė</option><option value="16">Susib. vieta</option>';
    const cfg = jget('opForm', {}) || {};
    const box = document.createElement('div'); box.id = 'abOp';
    box.style.cssText = 'position:fixed;top:40px;left:50%;transform:translateX(-50%);z-index:100000;background:#fffaf0;color:#222;border:2px solid #a33;border-radius:8px;padding:10px;max-height:88vh;overflow:auto;font:12px sans-serif;box-shadow:0 4px 20px rgba(0,0,0,.4);width:min(820px,96vw)';
    box.innerHTML = `<div style="display:flex;justify-content:space-between;margin-bottom:6px"><b>Operacija: fake + tikros atakos į vieno žaidėjo kaimus</b><button id="abOpX" style="border:0;background:#a33;color:#fff;border-radius:4px;cursor:pointer">✕</button></div>
      ${(() => { const eid = GM_getValue('opEditId', ''), ep = eid && wavesGet().find(q => q.id === eid); return ep ? `<div id="abOpEd" style="background:#e6f0ff;border:1px solid #58f;border-radius:4px;padding:4px;margin-bottom:6px"><b>✎ Redaguojamas planas „${esc(ep.opName || '')}“ (${ep.st}).</b> Pakeisk ir spausk „Apskaičiuoti“ → „Suplanuoti“ – senasis planas bus pakeistas. <button id="abOpEdX">Nebe­redaguoti</button></div>` : ''; })()}
      <div style="color:#a33;margin-bottom:6px">Visos bangos sudedamos į VIENĄ planą – jas siunčia tas pats bangų variklis (laikrodis sinchronizuojamas su serveriu). Langą palik atidarytą ir priekyje.</div>
      <div style="margin-bottom:6px;padding:4px;background:#f3eee0;border-radius:4px">Šablonas: <select id="abOpTs" style="${inp}"><option value="">—</option>${opTplGet().map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select>
        <button id="abOpTl">Įkelti</button> <button id="abOpTsv">💾 Išsaugoti kaip šabloną</button> <button id="abOpTd">Ištrinti</button></div>
      <div>Žaidėjas <input id="abOpP" size="16" value="${esc(cfg.p || '')}" style="${inp}"> <button id="abOpF">Rasti kaimus</button>
        &nbsp; papildomos koordinatės (x|y, po vieną eilutėje): <br><textarea id="abOpXY" rows="2" style="width:98%;${inp}">${esc(cfg.xy || '')}</textarea></div>
      <div id="abOpT" style="margin:6px 0"></div>
      <div style="padding:4px;background:#eef;border-radius:4px;margin:6px 0"><b>FAKE bangos</b> – kiekvienam „Fake“ kaimui po <input id="abOpN" size="3" value="${cfg.n || 10}" style="${inp}"> bangų, kas <input id="abOpG" size="3" value="${cfg.g != null ? cfg.g : 1}" style="${inp}"> s.
        <div style="margin:3px 0">Vienoje fake bangoje: ${unitIn('data-fu', cfg.fu || { t8: 1 })}</div>
        <div style="margin:3px 0">+ užpildas iki taikinio fake dydžio: <select id="abOpFl" style="${inp}"><option value="">— (be užpildo)</option>${Object.entries(WAVE_U).filter(([u]) => !['t9', 't10', 't11'].includes(u)).map(([u, n]) => `<option value="${u}"${(cfg.fl != null ? cfg.fl : 't1') === u ? ' selected' : ''}>${n}</option>`).join('')}</select>
          · paprasto kaimo fake dydis <input data-rmlive="1" id="abOpNs" size="2" value="${cfg.ns || 3}" style="${inp}">
          <div style="color:#666">Fake su MAŽIAU karių nei taikinio susibūrimo vietos lygis išsiduoda (gynėjas mato karių rūšis). Prie kiekvieno taikinio pasirink: Pagrindinis (susib. vieta 20 → 20 karių), Paprastas (skaičius čia) arba Kitas.</div></div>
        <div>Iš kurių kaimų (paeiliui): ${vs.map(v => `<label style="white-space:nowrap"><input type="checkbox" data-src="${v.did}" ${!cfg.src || cfg.src.includes(String(v.did)) ? 'checked' : ''}> ${esc(v.name)}</label>`).join(' ')}</div></div>
      <div style="padding:4px;background:#efe;border-radius:4px;margin:6px 0"><b>Ciklai</b>: kartoti <input data-rmlive="1" id="abOpCy" size="2" value="${cfg.cy || 1}" style="${inp}"> k. (kiekvieną kartą – kai VISI kariai grįš namie; fake kiekvieną ciklą – į visus kitus pažymėtus kaimus)
        <div id="abOpCyL"></div></div>
      <div>Nusileidimas: <label><input type="radio" name="abOpWhen" value="asap" ${cfg.when !== 'fixed' ? 'checked' : ''}> <b>kuo anksčiau</b> (apskaičiuoja pats)</label>
        <label><input type="radio" name="abOpWhen" value="auto" ${cfg.when === 'auto' ? 'checked' : ''}> <b>kai visi kariai (ir herojus) bus namie</b> – laukti iki <input id="abOpW" size="3" value="${cfg.w || 12}" style="${inp}"> val.</label>
        <label><input type="radio" name="abOpWhen" value="fixed" ${cfg.when === 'fixed' ? 'checked' : ''}> nurodytu laiku</label> <input id="abOpAt" type="datetime-local" step="1" value="${dflt}" style="${inp}"> ms <input id="abOpMs" size="4" value="${WAVE_MID}" style="${inp}">
        · reidai iš šių kaimų stabdomi likus <input id="abOpH" size="3" value="${WAVE_HOLD_H}" style="${inp}"> val.</div>
      <div style="margin-top:6px"><button id="abOpC" style="padding:3px 10px;font-weight:bold">1. Apskaičiuoti</button> <button id="abOpS" disabled style="padding:3px 10px;font-weight:bold">2. Suplanuoti</button></div>
      <div id="abOpR" style="margin:6px 0"></div>`;
    document.body.appendChild(box);
    const $ = id => document.getElementById(id);
    $('abOpX').onclick = () => box.remove();
    $('abOpTl').onclick = () => { const t = opTplGet().find(q => q.id === $('abOpTs').value); if (!t) return; jset('opForm', t.cfg); box.remove(); showOp(); };
    $('abOpTd').onclick = () => { const id = $('abOpTs').value; if (!id || !abConfirm('Ištrinti šabloną?')) return; jset('opTpl', opTplGet().filter(q => q.id !== id)); box.remove(); showOp(); };
    $('abOpTsv').onclick = () => { save(); const nm = abPrompt('Šablono pavadinimas:', ($('abOpP').value || 'operacija') + (+$('abOpCy').value > 1 ? ' – ' + $('abOpCy').value + ' ciklai' : '')); if (!nm) return; opTplSave(nm.trim(), jget('opForm', {})); $('abOpR').innerHTML = `<b style="color:#080">Šablonas „${esc(nm)}“ išsaugotas – jį gali paleisti ir iš telefono.</b>`; const sel = $('abOpTs'); sel.innerHTML = '<option value="">—</option>' + opTplGet().map(t => `<option value="${t.id}">${esc(t.name)}</option>`).join(''); };
    let targets = cfg.tg || [], draft = null, cycL = cfg.cyl || [];
    const nsV = () => { const e = document.getElementById('abOpNs'); return Math.max(1, Math.min(200, Math.round(+(e ? e.value : cfg.ns) || 3))); };                                 // [{x,y,name,player,pop,mode:'ne'|'fake'|'real',cat1,cat2,legs:[{did,u:{}}]}]
    const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const whenV = () => (box.querySelector('input[name=abOpWhen]:checked') || {}).value || 'asap', asap = () => whenV() === 'asap', autoM = () => whenV() === 'auto';
    const curCfg = () => ({ when: whenV(), w: +$('abOpW').value || 12, p: $('abOpP').value, xy: $('abOpXY').value, n: +$('abOpN').value, g: +$('abOpG').value, fu: readU('[data-fu]'), fl: $('abOpFl').value, ns: nsV(), cy: +$('abOpCy').value || 1, cyl: cycL, src: [...box.querySelectorAll('[data-src]:checked')].map(i => i.dataset.src), tg: targets, ms: $('abOpMs').value, h: $('abOpH').value });
    const save = () => { try { jset('opForm', curCfg()); } catch (e) {} };
    const readU = (sel, root = box) => { const o = {}; root.querySelectorAll(sel).forEach(i => { const v = i.value.trim(); if (!v) return; const u = i.getAttribute(sel.slice(1, -1)); if (wvIsAll(v)) o[u] = WV_ALL; else if (+v > 0) o[u] = +v; }); return o; };
    let paintT = () => {
      const near = t => Math.min(...vs.filter(v => v.x != null).map(v => dist(v, t)));
      $('abOpT').innerHTML = targets.length ? targets.map((t, i) => `<div data-i="${i}" style="border-top:1px solid #e5d9c5;padding:3px 0">
          <select data-rmlive="1" data-mode style="${inp}"><option value="ne"${t.mode === 'ne' ? ' selected' : ''}>—</option><option value="fake"${t.mode === 'fake' ? ' selected' : ''}>Fake</option><option value="real"${t.mode === 'real' ? ' selected' : ''}>TIKRA</option></select>
          <b>${esc(t.name || '?')}</b> (${t.x}|${t.y}) ${t.pop ? t.pop + ' gyv.' : ''} · iki artimiausio tavo kaimo ${near(t).toFixed(1)} lauk.
          ${t.mode !== 'ne' ? ` · fake: <select data-rmlive="1" data-kind style="${inp}">${[['main', 'Pagrindinis (20)'], ['norm', `Paprastas (${nsV()})`], ['num', 'Kitas skaičius']].map(([k, n]) => `<option value="${k}"${opKind(t, targets) === k ? ' selected' : ''}>${n}</option>`).join('')}</select>${opKind(t, targets) === 'num' ? ` <input data-fs size="2" value="${t.fs || 20}" style="${inp}">` : ''}` : ''}
          ${t.mode === 'real' ? `<div style="margin:3px 0 0 16px;background:#fee;padding:3px;border-radius:4px">Katapultų taikinys <select data-c1 style="${inp}">${cats}</select> 2-as <select data-c2 style="${inp}"><option value="0">—</option>${cats}</select>
            ${(t.legs || []).map((l, j) => `<div data-j="${j}" style="margin:3px 0">${j + 1}. iš <select data-did style="${inp}">${opt}</select> ${unitIn('data-ru', l.u)} <button data-del>✕</button></div>`).join('')}
            <button data-add>+ banga</button> <span style="color:#666">(eilės tvarka – nusileidimo tvarka; ALL = visi namie)</span></div>` : ''}</div>`).join('') : '<i>Įrašyk žaidėją ir spausk „Rasti kaimus“ arba įrašyk koordinates.</i>';
      [...$('abOpT').children].forEach(row => {
        const t = targets[+row.dataset.i]; if (!t) return;
        row.querySelector('[data-mode]').onchange = e => { t.mode = e.target.value; if (t.mode === 'real' && !(t.legs || []).length) t.legs = [{ did: String(GM_getValue('heroHomeDid', '') || (vs[0] || {}).did), u: {} }]; draft = null; $('abOpS').disabled = true; paintT(); save(); };
        const fs = row.querySelector('[data-fs]'); if (fs) fs.onchange = () => { t.fs = Math.max(1, Math.min(200, Math.round(+fs.value || 20))); draft = null; $('abOpS').disabled = true; save(); };
        const kd = row.querySelector('[data-kind]'); if (kd) kd.onchange = () => { t.kind = kd.value; draft = null; $('abOpS').disabled = true; paintT(); save(); };
        const c1 = row.querySelector('[data-c1]'), c2 = row.querySelector('[data-c2]');
        if (c1) { c1.value = String(t.cat1 || 99); c1.onchange = () => { t.cat1 = +c1.value; save(); }; }
        if (c2) { c2.value = String(t.cat2 || 0); c2.onchange = () => { t.cat2 = +c2.value; save(); }; }
        row.querySelectorAll('[data-j]').forEach(lr => { const l = t.legs[+lr.dataset.j], sd = lr.querySelector('[data-did]'); sd.value = String(l.did);
          sd.onchange = () => { l.did = sd.value; save(); }; lr.querySelectorAll('[data-ru]').forEach(i => { i.oninput = () => { l.u = readU('[data-ru]', lr); save(); }; });
          lr.querySelector('[data-del]').onclick = () => { t.legs.splice(+lr.dataset.j, 1); paintT(); save(); }; });
        const ad = row.querySelector('[data-add]'); if (ad) ad.onclick = () => { t.legs.push({ did: (t.legs[t.legs.length - 1] || {}).did || (vs[0] || {}).did, u: {} }); paintT(); save(); };
      });
    };
    const paintCy = () => {
      const n = Math.max(1, Math.min(30, +$('abOpCy').value || 1)), pool = targets.filter(t => t.mode !== 'ne'), r0 = targets.find(t => t.mode === 'real');
      if (n <= 1) { $('abOpCyL').innerHTML = ''; return; }
      if (!r0) { $('abOpCyL').innerHTML = '<span style="color:#a60">Ciklams reikia bent vieno „TIKRA“ kaimo (jo bangos kartojamos kiekvieną ciklą).</span>'; return; }
      const optT = sel => pool.map(t => `<option value="${t.x}|${t.y}"${sel === t.x + '|' + t.y ? ' selected' : ''}>${esc(t.name || '?')} (${t.x}|${t.y})</option>`).join('');
      $('abOpCyL').innerHTML = `<div style="color:#666">1 ciklas – TIKRA į ${esc(r0.name || '?')} (${r0.x}|${r0.y}); kituose cikluose tos pačios tikros bangos eina į čia pasirinktą kaimą:</div>` +
        [...Array(n - 1)].map((_, i) => `<div>${i + 2} ciklas – TIKRA į <select data-cy="${i}" style="${inp}">${optT(cycL[i] || (r0.x + '|' + r0.y))}</select></div>`).join('');
      $('abOpCyL').querySelectorAll('[data-cy]').forEach(sl => { sl.onchange = () => { cycL[+sl.dataset.cy] = sl.value; draft = null; $('abOpS').disabled = true; save(); }; });
    };
    { const pt = paintT; paintT = () => { pt(); paintCy(); }; }
    paintT();
    $('abOpCy').addEventListener('input', () => paintCy());
    $('abOpNs').addEventListener('change', () => paintT());
    box.addEventListener('input', e => { if (!e.target.closest('#abOpT')) { draft = null; $('abOpS').disabled = true; save(); } });
    $('abOpF').onclick = () => {
      const pl = plKey($('abOpP').value), keep = new Map(targets.map(t => [t.x + '|' + t.y, t]));
      const found = pl ? Object.values(jget('farms', {}) || {}).filter(f => plKey(f.player) === pl) : [];
      const extra = [...$('abOpXY').value.matchAll(/(-?\d+)\s*[|;, ]\s*(-?\d+)/g)].map(m => ({ x: +m[1], y: +m[2] }));
      const all = [...found.map(f => ({ x: f.x, y: f.y, name: f.name, player: f.player, ally: f.ally, aid: f.aid, pop: (f.hist && f.hist.length ? f.hist[f.hist.length - 1][1] : f.pop) || 0 })), ...extra.map(e => { const f = Object.values(jget('farms', {}) || {}).find(q => q.x === e.x && q.y === e.y) || {}; return { x: e.x, y: e.y, name: f.name || (e.x + '|' + e.y), player: f.player, ally: f.ally, aid: f.aid, pop: f.pop || 0 }; })];
      const uniq = []; for (const t of all) if (!uniq.some(u => u.x === t.x && u.y === t.y)) uniq.push(t);
      targets = uniq.sort((a, b) => b.pop - a.pop).map(t => ({ ...t, ...(keep.get(t.x + '|' + t.y) ? { mode: keep.get(t.x + '|' + t.y).mode, legs: keep.get(t.x + '|' + t.y).legs, cat1: keep.get(t.x + '|' + t.y).cat1, cat2: keep.get(t.x + '|' + t.y).cat2, kind: keep.get(t.x + '|' + t.y).kind, fs: keep.get(t.x + '|' + t.y).fs } : { mode: 'ne' }) }));
      $('abOpR').innerHTML = pl && !found.length ? `<span style="color:#a60">Žaidėjo „${esc($('abOpP').value)}“ kaimų žemėlapio duomenyse nėra (per toli nuo apžvelgtų vietų?) – įrašyk koordinates.</span>` : `Rasta kaimų: ${found.length}${extra.length ? ` + ${extra.length} pagal koordinates` : ''}.`;
      draft = null; $('abOpS').disabled = true; paintT(); save();
    };
    const build = () => {
      const T = asap() || autoM() ? Date.now() + 48 * 3600000 : new Date($('abOpAt').value).getTime(); if (!Number.isFinite(T)) throw new Error('įrašyk nusileidimo laiką');   // „kuo anksčiau“ – laikas nustatomas po kelionių skaičiavimo
      return opBuild(curCfg(), vs, T);
    };
    $('abOpC').onclick = async () => {
      $('abOpS').disabled = true; $('abOpR').textContent = 'skaičiuoju… (kiekvienam kaimui ir taikiniui – kelionės laikas)';
      try {
        const p = build(), lines = []; let bad = 0, lackAny = false;
        const need = {}; for (const l of p.legs) { const o = need[l.did] = need[l.did] || {}; for (const [u, c] of Object.entries(l.troops)) if (c > 0) o[u] = (o[u] || 0) + c; }
        const av = {}; for (const did of Object.keys(need)) { try { av[did] = await waveAvail(did); } catch (e) { av[did] = {}; } }
        try { await waveResolve(p, av); } catch (e) {}
        const durC = {};
        for (const l of p.legs) {
          const key = l.did + '@' + l.x + '|' + l.y + '@' + Object.keys(legT(l)).filter(u => legT(l)[u]).sort().join(',');
          if (durC[key] != null) { if (typeof durC[key] === 'number') l.dur = durC[key]; else { l.err = durC[key]; if (/^trūksta/.test(durC[key])) lackAny = true; else bad++; } continue; }
          try { const pr = await wavePrep(p, l); l.dur = durC[key] = pr.dur; } catch (e) { l.err = durC[key] = e.message; if (/^trūksta/.test(e.message)) lackAny = true; else bad++; }
        }
        try { await fetch(`/dorf1.php?newdid=${DID}`, { credentials: 'include' }); } catch (e) {}
        const now = Date.now(), vn = d => (vs.find(v => String(v.did) === String(d)) || {}).name || d;
        lines.push('<b>Karių poreikis pagal kaimą</b> (namie / reikia):');
        for (const [did, o] of Object.entries(need)) { const sh = Object.entries(o).map(([u, c]) => { const a = (av[did] || {})[u] || 0, ok = a >= c; if (!ok) lackAny = true; return `<span style="color:${ok ? '#080' : '#b00'}">${WAVE_U[u]} ${a}/${c}</span>`; }).join(', '); lines.push(`<div>· ${esc(vn(did))}: ${sh}</div>`); }
        { const seen = new Set(); const fl2 = p.legs.filter(l => l.fake && !seen.has(l.x + '|' + l.y) && seen.add(l.x + '|' + l.y)).map(l => `${l.x}|${l.y}: ${Object.entries(l.troops).map(([u, c]) => `${c} ${WAVE_U[u]}`).join(' + ')} (dydis ${l.fs})`);
          if (fl2.length) lines.push(`<div><b>Fake bangos</b> (×${+$('abOpN').value || 1} kiekvienam): ${esc(fl2.join('; '))}</div>`);
          if (p.opc) lines.push(`<div style="color:#060"><b>Ciklai: ${p.loop.max}</b> – 1: ${p.x}|${p.y}; ${p.opc.list.map((c, i) => `${i + 2}: ${c}`).join('; ')}. Kiekvienas kitas ciklas – kai visi kariai grįš namie.</div>`); }
        const errs = p.legs.filter(l => l.err); if (errs.length) lines.push(`<div style="color:#b00">✘ ${errs.length} bangos: ${esc([...new Set(errs.map(l => l.err))].join('; ').slice(0, 300))}</div>`);
        // v23.16: „kuo anksčiau“ – nusileidimas = kai pirmoji (ilgiausios kelionės) banga gali išeiti po WAVE_LEAD + 60 s, suapvalinta iki sekundės
        const asapT = () => { const ls = p.legs.filter(l => l.dur != null); if (!ls.length) return p.T; const need = Math.max(...ls.map(l => l.dur * 1000 - (p.mid != null ? p.mid : WAVE_MID) - (l.off || 0))); return Math.ceil((Date.now() + (WAVE_LEAD + 60) * 1000 + need) / 1000) * 1000; };
        if (asap()) { p.T = asapT(); p.asapT = true; const d = new Date(p.T - new Date(p.T).getTimezoneOffset() * 60000); $('abOpAt').value = d.toISOString().slice(0, 19); }
        const sends = p.legs.filter(l => l.dur != null).map(l => waveSendAt(p, l));
        p.lack = lackAny;
        if (autoM() || lackAny) lines.push(`<div style="color:#06c">⏳ Režimas „kai visi namie“: skriptas tikrins karius kas 2,5–4 min. (iki ${+$('abOpW').value || 12} val.). Kai VISI (ir herojus) bus namie – pats parinks nusileidimą (pirmoji banga po ~3 min.) ir išsiųs. Trūkstami kariai dabar – ne klaida.</div>`);
        if (lackAny && !autoM()) lines.push(`<div style="color:#06c"><b>Dabar trūksta karių (pvz. herojaus) – planas bus „laukia“ ir išsiųstas pats, kai visi grįš.</b> Spausk „2. Suplanuoti“.</div>`);
        else if (!lackAny && sends.length) { const e = Math.min(...sends), lt = Math.max(...sends); lines.push(`<div>Pirmas siuntimas <b>${hms(e)}</b>, paskutinis <b>${hms(lt)}</b>. Nusileidimas <b>${hms(p.T)}</b>. Bangų: ${p.legs.filter(l => l.fake).length} fake + ${p.legs.filter(l => !l.fake).length} tikrų.</div>`);
          if (e < now + (WAVE_LEAD + 30) * 1000) { lines.push(`<div style="color:#b00">Per mažai laiko – pirmas siuntimas turi būti ne anksčiau kaip po ${WAVE_LEAD + 30} s. Anksčiausias galimas nusileidimas ~<b>${hms(asapT())}</b> – pasirink „kuo anksčiau“ arba vėlesnį laiką.</div>`); bad++; } }
        $('abOpR').innerHTML = lines.join('');
        if (!bad) { draft = p; $('abOpS').disabled = false; } else draft = null;
      } catch (e) { $('abOpR').innerHTML = `<span style="color:#b00">${esc(e.message)}</span>`; }
    };
    if ($('abOpEdX')) $('abOpEdX').onclick = () => { GM_setValue('opEditId', ''); $('abOpEd').remove(); };
    $('abOpS').onclick = () => {
      if (!draft) return;
      if (draft.asapT && !draft.lack) {                                                     // užtrukai prieš spausdamas – laikas perskaičiuojamas, kad pirmoji banga spėtų
        const need = Math.max(...draft.legs.map(l => l.dur * 1000 - (draft.mid != null ? draft.mid : WAVE_MID) - (l.off || 0)));
        const T2 = Math.ceil((Date.now() + (WAVE_LEAD + 45) * 1000 + need) / 1000) * 1000; if (T2 > draft.T) draft.T = T2;
      }
      if (!abConfirm(`Suplanuoti operaciją: ${draft.legs.filter(l => l.fake).length} fake + ${draft.legs.filter(l => !l.fake).length} tikrų bangų, ${autoM() || draft.lack ? 'siųsti, kai visi kariai (ir herojus) bus namie' : 'nusileidimas ' + hms(draft.T)}?`)) return;
      if (autoM() || draft.lack) { draft.st = 'laukia'; draft.auto = true; draft.T = null; draft.waitH = Math.max(0.5, Math.min(72, +$('abOpW').value || 12)); draft.autoUntil = Date.now() + draft.waitH * 3600000; }
      const a = wavesGet(); a.push({ ...draft, legs: draft.legs.map(l => { const c = { ...l }; delete c.err; delete c.sent; delete c.firing; delete c.rt; if (draft.auto) delete c.dur; return c; }) }); wavesSet(a); opEditFinish();
      actLog(`OPERACIJA „${draft.opName}“: ${draft.auto ? `paruošta ${draft.legs.length} bangų – siųsiu, kai visi kariai bus namie` : `suplanuota ${draft.legs.length} bangų, nusileidimas ${hms(draft.T)}`}`, 'b');
      $('abOpR').innerHTML = '<b style="color:#080">Suplanuota. Planų sąrašas – „Bangos (sinchroninis siuntimas)“.</b>'; $('abOpS').disabled = true; draft = null;
    };
  }
  function showWaves() {
    const old = document.getElementById('abWv'); if (old) { old.remove(); return; }
    const vs = ownVillageList(), esc = x => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;'), pad = n => String(n).padStart(2, '0');
    const d0 = new Date(Date.now() + 15 * 60000), dflt = `${d0.getFullYear()}-${pad(d0.getMonth() + 1)}-${pad(d0.getDate())}T${pad(d0.getHours())}:${pad(d0.getMinutes())}:00`;
    const opt = vs.map(v => `<option value="${v.did}">${esc(v.name)}</option>`).join('');
    const box = document.createElement('div'); box.id = 'abWv';
    box.style.cssText = 'position:fixed;top:50px;left:50%;transform:translateX(-50%);z-index:100000;background:#fffaf0;color:#222;border:2px solid #a33;border-radius:8px;padding:10px;max-height:85vh;overflow:auto;font:12px sans-serif;box-shadow:0 4px 20px rgba(0,0,0,.4);width:min(760px,95vw)';
    const inp = 'padding:2px 4px;border:1px solid #999;border-radius:3px';
    box.innerHTML = `<div style="display:flex;justify-content:space-between;margin-bottom:6px"><b>Sinchroninės bangos (kelių kaimų kariai – ta pati sekundė)</b><button id="abWvX" style="border:0;background:#a33;color:#fff;border-radius:4px;cursor:pointer">✕</button></div>
      <div style="color:#a33;margin-bottom:6px"><b>Palik šį žaidimo langą atidarytą ir priekyje, kompiuteris neturi užmigti.</b> Likus ~2,5 min. iki pirmo siuntimo skriptas nustoja visko kito ir tik ruošia bangas. Pirmą kartą išbandyk su 1 legionieriumi į savo kaimą (Pastiprinimas).</div>
      <div style="margin-bottom:6px;padding:4px;background:#eef"><b>Kada siųsti:</b>
        <label><input type="radio" name="abWvM" value="auto" checked> kai tik VISI kariai bus namie (automatiškai, veikia ir naktį, ir per pauzes)</label>
        &nbsp; <label><input type="radio" name="abWvM" value="fixed"> fiksuotu nusileidimo laiku</label>
        · laukti kariams ne ilgiau kaip <input id="abWvW" size="3" value="12" style="padding:2px 4px;border:1px solid #999;border-radius:3px"> val.</div>
      <div style="margin-bottom:6px">Taikinys X <input id="abWvX1" size="4" style="${inp}"> Y <input id="abWvY1" size="4" style="${inp}"> Rūšis <select id="abWvT" style="${inp}"><option value="3">Puolimas</option><option value="4">Reidas</option><option value="5">Pastiprinimas</option></select>
        &nbsp; Katapultų taikinys 1 <select id="abWvC1" style="${inp}"><option value="99">Atsitiktinai</option><option value="25">Rezidencija</option><option value="26">Valdovų rūmai</option><option value="19">Kareivinės</option><option value="20">Arklidė</option><option value="21">Dirbtuvės</option><option value="13">Kalvė</option><option value="22">Akademija</option><option value="16">Susibūrimo vieta</option><option value="24">Rotušė</option><option value="18">Ambasada</option><option value="17">Turgavietė</option><option value="10">Sandėlis</option><option value="11">Klėtis</option><option value="38">Didysis sandėlis</option><option value="39">Didžioji klėtis</option><option value="15">Gyvenamasis pastatas</option><option value="27">Iždinė</option><option value="28">Prekybos rūmai</option><option value="14">Arena</option><option value="1">Medžių kirtavietė</option><option value="2">Molio karjeras</option><option value="3">Geležies kasykla</option><option value="4">Grūdų ferma</option></select> 2 <select id="abWvC2" style="${inp}"><option value="99">Atsitiktinai</option><option value="0">– nėra antro taikinio –</option><option value="25">Rezidencija</option><option value="26">Valdovų rūmai</option><option value="19">Kareivinės</option><option value="20">Arklidė</option><option value="21">Dirbtuvės</option><option value="13">Kalvė</option><option value="22">Akademija</option><option value="16">Susibūrimo vieta</option><option value="24">Rotušė</option><option value="18">Ambasada</option><option value="17">Turgavietė</option><option value="10">Sandėlis</option><option value="11">Klėtis</option><option value="38">Didysis sandėlis</option><option value="39">Didžioji klėtis</option><option value="15">Gyvenamasis pastatas</option><option value="27">Iždinė</option><option value="28">Prekybos rūmai</option><option value="14">Arena</option><option value="1">Medžių kirtavietė</option><option value="2">Molio karjeras</option><option value="3">Geležies kasykla</option><option value="4">Grūdų ferma</option></select>
        &nbsp; Nusileidimas <input id="abWvAt" type="datetime-local" step="1" value="${dflt}" style="${inp}"> sekundės dalis (ms) <input id="abWvMs" size="4" value="${WAVE_MID}" style="${inp}">
        <br>Karių rezervas: reidai iš šių kaimų stabdomi likus <input id="abWvH" size="3" value="${WAVE_HOLD_H}" style="${inp}"> val. iki siuntimo (kad kariai spėtų grįžti)</div>
      <div style="margin:4px 0;padding:4px;background:#fee;border-radius:4px"><label><input type="checkbox" id="abWvLp"> <b>KAMPANIJA (kaimo užėmimas):</b> kai kariai grįžta, skriptas pats iš naujo suplanuoja tas pačias bangas</label>
        · daugiausia ciklų <input id="abWvLm" size="3" value="12" style="${inp}">
        <br><label><input type="checkbox" id="abWvNs" checked> taranus ir katapultas pilnai siųsti TIK pirmame cikle (kituose cikluose – ne daugiau kaip 10 taranų ir 10 katapultų bangoje, katapultos – į Rezidenciją: kad apgriautų naują sieną / Rezidenciją, bet nenugriautų kaimo, kurį užimi)</label>
        <br><span style="color:#666">Sustoja, kai kaimas tampa tavo, pasiekus ciklų skaičių arba pritrūkus karių (tada nesiunčiamas nė vienas būrys). Per naktį skirtukas turi likti atidarytas, kompiuteris neturi užmigti.</span></div>
      <div id="abWvL"></div><button id="abWvA" style="margin:4px 0;padding:2px 8px">+ banga</button>
      <span style="margin-left:8px;white-space:nowrap">⧉ kartoti bangą nr. <input id="abWvRpI" size="2" placeholder="pask." style="${inp}"> kol bus iš viso <input id="abWvRpN" size="3" value="30" style="${inp}"> bangų, kas <input id="abWvRpD" size="4" value="1000" style="${inp}"> ms <button id="abWvRp" style="padding:2px 8px">Pridėti kopijas</button></span>
      <div style="margin:8px 0 2px;padding:4px;background:#eef6ff;border-radius:4px"><b>VĖLESNIEMS CIKLAMS</b> (kampanija): kai kariai grįžta po pirmo puolimo, skriptas pats paleidžia šias bangas (pvz. be taranų ir katapultų). Palik tuščią – kartosis tos pačios bangos.
        <div id="abWvL2"></div><button id="abWvA2" style="margin:4px 0;padding:2px 8px">+ banga vėlesniems ciklams</button></div>
      <div style="color:#666;margin:2px 0 6px">Kiekvienai bangai įrašyk, kiek kokių karių siųsti (tuščia = 0). Kiekviena banga gali eiti iš skirtingo kaimo. „Poslinkis“: kuo mažesnis, tuo anksčiau banga nusileidžia. Skirtingų poslinkių bangos nusileidžia bent 1 SEKUNDE viena nuo kitos (žaidimas tą pačią sekundę nusileidžiančias atakas apdoroja išsiuntimo tvarka, todėl milisekundžių nepakanka): valymo banga 0, senatorių banga 1000. Nusileidimo laikas turi būti vėlesnis nei dabar + kelionės trukmė + 2 min.</div>
      <div><button id="abWvC" style="padding:3px 10px;font-weight:bold">1. Apskaičiuoti</button> <button id="abWvS" disabled style="padding:3px 10px;font-weight:bold">2. Suplanuoti</button> <span id="abWvClk" style="color:#666"></span></div>
      <div id="abWvR" style="margin:6px 0"></div><hr><b>Planai</b> <button id="abWvCA" style="margin-left:8px;padding:2px 8px;background:#a33;color:#fff;border:0;border-radius:4px;cursor:pointer">■ Atšaukti VISUS aktyvius planus ir kampaniją</button><div id="abWvP"></div>`;
    document.body.appendChild(box);
    const $ = id => document.getElementById(id);
    $('abWvX').onclick = () => box.remove();
    const addLeg = (cid) => {
      cid = typeof cid === 'string' ? cid : 'abWvL';
      const i = $(cid).children.length, row = document.createElement('div'); row.style.margin = '2px 0';
      row.style.cssText = 'margin:4px 0;padding:3px 0;border-top:1px solid #e5d9c5';
      row.innerHTML = `<b>${i + 1}.</b> kaimas, iš kurio siųsti: <select style="${inp}">${opt}</select> &nbsp; poslinkis (ms; 1000 = 1 sek.) <input data-ms size="5" value="${i * 1000}" style="${inp}"> <button style="padding:0 6px">✕ pašalinti bangą</button>
        <div style="margin:3px 0 0 18px;display:flex;flex-wrap:wrap;gap:3px 10px">${Object.entries(WAVE_U).map(([u, n]) => `<label style="white-space:nowrap">${n} <input data-u="${u}" size="5" placeholder="0" title="skaičius arba ALL – visi tuo metu namie esantys" style="${inp}"></label>`).join('')}</div>`;
      row.querySelector('button').onclick = () => { row.remove(); [...$(cid).children].forEach((r, k) => { r.firstChild.textContent = (k + 1) + '.'; }); $('abWvS').disabled = true; };
      $(cid).appendChild(row); $('abWvS').disabled = true;
    };
    addLeg(); addLeg(); $('abWvA').onclick = () => addLeg('abWvL'); $('abWvA2').onclick = () => addLeg('abWvL2');
    $('abWvRp').onclick = () => {                     // v23.35: tos pačios bangos kopijos iš paskos (pvz. hammer + 30 katapultų bangų) – nereikia pildyti kiekvienos
      const rows = [...$('abWvL').children]; if (!rows.length) return abAlert('Pirma užpildyk bent vieną bangą.');
      const ix = String($('abWvRpI').value).trim() === '' ? rows.length : parseInt($('abWvRpI').value, 10);
      if (!(ix >= 1 && ix <= rows.length)) return abAlert(`Bangos nr. turi būti nuo 1 iki ${rows.length}.`);
      const tot = Math.min(100, parseInt($('abWvRpN').value, 10) || 0), step = Math.max(0, parseInt($('abWvRpD').value, 10) || 1000);
      if (tot <= rows.length) return abAlert(`Jau yra ${rows.length} bangų – įrašyk didesnį bendrą skaičių.`);
      const src = rows[ix - 1], did = src.querySelector('select').value, u = {}; src.querySelectorAll('[data-u]').forEach(i => { u[i.dataset.u] = i.value; });
      if (!Object.values(u).some(v => String(v).trim() !== '' && String(v).trim() !== '0')) return abAlert(`Banga nr. ${ix} tuščia – įrašyk jos karius.`);
      let off = Math.max(...rows.map(r => parseInt(r.querySelector('[data-ms]').value, 10) || 0));
      for (let k = rows.length; k < tot; k++) { addLeg('abWvL'); const r = $('abWvL').lastChild; off += step;
        r.querySelector('select').value = did; r.querySelector('[data-ms]').value = off; r.querySelectorAll('[data-u]').forEach(i => { i.value = u[i.dataset.u] || ''; }); }
      try { saveForm(); } catch (e) {}
      $('abWvR').innerHTML = `<b style="color:#060">Pridėta ${tot - rows.length} bangų (kopijos nr. ${ix}).</b> Iš viso ${tot}. Spausk „1. Apskaičiuoti“.`;
    };
    // v22.22: formos turinys įsimenamas (taikinys, kariai, parinktys) – nereikia kaskart rašyti iš naujo; išvalyk ranka, jei nebereikia
    const FORM_IDS = ['abWvX1', 'abWvY1', 'abWvT', 'abWvC1', 'abWvC2', 'abWvW', 'abWvMs', 'abWvH', 'abWvLm'];
    const rowsOf = cid => [...$(cid).children].map(r => { const u = {}; r.querySelectorAll('[data-u]').forEach(i => { if (i.value !== '') u[i.dataset.u] = i.value; }); return { did: r.querySelector('select').value, off: r.querySelector('[data-ms]').value, u }; });
    const saveForm = () => { try { const o = { v: {}, lp: $('abWvLp').checked, ns: $('abWvNs').checked, mode: (document.querySelector('input[name=abWvM]:checked') || {}).value || 'auto', L: rowsOf('abWvL'), L2: rowsOf('abWvL2') }; FORM_IDS.forEach(id => { o.v[id] = $(id).value; }); jset('wvForm', o); } catch (e) {} };
    const restoreForm = () => {
      let o = null; try { o = jget('wvForm', null); } catch (e) {} if (!o) return;
      try {
        FORM_IDS.forEach(id => { if (o.v && o.v[id] != null) $(id).value = o.v[id]; });
        $('abWvLp').checked = !!o.lp; if (o.ns != null) $('abWvNs').checked = !!o.ns;
        const rd = document.querySelector('input[name=abWvM][value=' + (o.mode === 'fixed' ? 'fixed' : 'auto') + ']'); if (rd) rd.checked = true;
        const fill = (cid, rows) => { if (!rows || !rows.length) return; $(cid).innerHTML = ''; for (const l of rows) { addLeg(cid); const r = $(cid).lastChild; if ([...r.querySelector('select').options].some(x => x.value === l.did)) r.querySelector('select').value = l.did; r.querySelector('[data-ms]').value = l.off; for (const [u, n] of Object.entries(l.u || {})) { const i = r.querySelector('[data-u="' + u + '"]'); if (i) i.value = n; } } };
        fill('abWvL', o.L); fill('abWvL2', o.L2); $('abWvS').disabled = true;
      } catch (e) {}
    };
    restoreForm();
    box.addEventListener('input', saveForm); box.addEventListener('change', saveForm); box.addEventListener('click', () => setTimeout(saveForm, 80));
    let draft = null, editId = null, editCyc = null;   // v22.18: „Redaguoti“ – laukiančio plano įkėlimas į formą (išsaugojus senasis pakeičiamas)
    const readDraft = () => {
      const x = parseInt($('abWvX1').value, 10), y = parseInt($('abWvY1').value, 10), T = new Date($('abWvAt').value).getTime();
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('įrašyk taikinio koordinates');
      { const f = Object.values(jget('farms', {}) || {}).find(q => q.x === x && q.y === y); if (f && isMyAlly(f)) throw new Error(`taikinys ${x}|${y} („${f.player || '?'}“ [${f.ally || ''}]) – draugas / „nepulti“ sąraše`); }   // v22.77
      const auto = document.querySelector('input[name=abWvM]:checked').value === 'auto', waitH = Math.max(0.1, Math.min(72, parseFloat($('abWvW').value) || 12));
      if (!auto && !Number.isFinite(T)) throw new Error('įrašyk nusileidimo laiką');
      const legs = [...$('abWvL').children].map(r => { const s = r.querySelector('select'), tr = {}; r.querySelectorAll('[data-u]').forEach(i => { if (wvIsAll(i.value)) { tr[i.dataset.u] = WV_ALL; return; } const n = parseInt(i.value, 10); if (n > 0) tr[i.dataset.u] = n; }); return { did: s.value, name: s.options[s.selectedIndex].text, troops: tr, off: parseInt(r.querySelector('[data-ms]').value, 10) || 0 }; }).filter(l => Object.keys(l.troops).length);
      // v22.17: Travian nusileidimo laiką saugo SEKUNDĖMIS, o tą pačią sekundę nusileidžiančios atakos apdorojamos išsiuntimo (įvykio sukūrimo) tvarka – ilgesnės kelionės banga išeina anksčiau, todėl nusileisdavo pirma
      //         (senatorius pirma valymo ir žūdavo). ms poslinkis tos tvarkos nekeičia. Todėl skirtingų poslinkių bangas keliam bent 1 sekunde viena nuo kitos (tvarka išlieka).
      const normOffs = arr => { const d = [...new Set(arr.map(l => l.off))].sort((a, b) => a - b); arr.forEach(l => { l.off = d.indexOf(l.off) * 1000; }); };
      normOffs(legs);
      if (!legs.length) throw new Error('įrašyk bent vieną bangą su kariais');
      const legs2 = [...$('abWvL2').children].map(r => { const s = r.querySelector('select'), tr = {}; r.querySelectorAll('[data-u]').forEach(i => { if (wvIsAll(i.value)) { tr[i.dataset.u] = WV_ALL; return; } const n = parseInt(i.value, 10); if (n > 0) tr[i.dataset.u] = n; }); return { did: s.value, name: s.options[s.selectedIndex].text, troops: tr, off: parseInt(r.querySelector('[data-ms]').value, 10) || 0 }; }).filter(l => Object.keys(l.troops).length);
      normOffs(legs2);
      return { x, y, type: +$('abWvT').value, cat1: +$('abWvC1').value || 99, cat2: $('abWvC2').value === '0' ? 0 : (+$('abWvC2').value || 99), auto, waitH, T: auto ? null : Math.floor(T / 1000) * 1000, mid: Math.max(0, Math.min(900, parseInt($('abWvMs').value, 10) || 0)), hold: Math.max(0, Math.min(48, parseFloat($('abWvH').value) || 0)), legs, ...(legs2.length && $('abWvLp').checked ? { legs2 } : {}), ...($('abWvLp').checked ? { loop: { on: true, max: Math.max(0, parseInt($('abWvLm').value, 10) || 0), waitH, noSiege: $('abWvNs').checked }, cyc: editCyc || 1 } : {}) };
    };
    $('abWvC').onclick = async () => {
      $('abWvS').disabled = true; $('abWvR').textContent = 'skaičiuoju…';
      try {
        const p = readDraft(); const lines = []; let bad = 0;
        try { await waveResolve(p); } catch (e) {}                       // v22.30: parodyti, kiek dabar būtų ALL
        for (const l of p.legs) {
          try { const pr = await wavePrep(p, l); l.dur = pr.dur; }
          catch (e) { l.err = e.message; if (/^trūksta/.test(e.message)) { if (!p.auto) { p.auto = true; p.T = null; p.lackAuto = true; } } else bad++; }   // v23.17: trūksta (pvz. herojaus) – planas lauks, kol visi grįš
        }
        let lack = []; try { lack = await waveCheckAll(p); } catch (e) {}
        try { await fetch(`/dorf1.php?newdid=${DID}`, { credentials: 'include' }); } catch (e) {}
        const now = Date.now(); let early = Infinity;
        for (const l of p.legs) {
          const tr = Object.entries(l.troops).map(([u, n]) => (n === WV_ALL ? `VISI (dabar ${(l.rt || {})[u] || 0})` : n) + ' ' + (WAVE_U[u] || u)).join(', ');
          if (l.err) { lines.push(`<div style="color:${p.auto && /^trūksta/.test(l.err) ? '#a60' : '#b00'}">${p.auto && /^trūksta/.test(l.err) ? '⏳' : '✘'} ${esc(l.name)}: ${esc(l.err)}</div>`); continue; }
          if (p.auto) { lines.push(`<div>✔ ${esc(l.name)}: ${tr} – kelionė <b>${fmtDur(l.dur)}</b></div>`); continue; }
          const at = waveSendAt(p, l); early = Math.min(early, at);
          lines.push(`<div>✔ ${esc(l.name)}: ${tr} – kelionė <b>${fmtDur(l.dur)}</b>, siųsti <b>${hms(at)}.${String(at % 1000).padStart(3, '0')}</b>${at < now + 120000 ? ' <span style="color:#b00">(per anksti spėti – reikia ≥ 2 min.)</span>' : ''}</div>`);
        }
        if (lack.length) lines.push(`<div style="color:#a60;margin-top:4px">Dabar namie dar trūksta: ${esc(lack.join('; '))}.${p.auto ? ' Skriptas lauks, kol grįš, ir tada pats išsiųs.' : ' Fiksuotu laiku siunčiant, jei iki siuntimo nepagausi – nebus išsiųsta nieko.'}</div>`);
        if (p.auto) {
          lines.push(`<div style="margin-top:4px">Siuntimas: kai tik visi kariai namie (laukti iki ${p.waitH} val.). Nusileidimas bus ~${fmtDur(Math.max(...p.legs.map(l => l.dur || 0)) + WAVE_LEAD + 45)} po to, kai kariai bus namie.</div>`);
          $('abWvR').innerHTML = lines.join('');
          if (!bad) { draft = p; $('abWvS').disabled = false; } else draft = null;
          return;
        }
        const bTime = p.T < now + 150000;
        lines.push(`<div style="margin-top:4px">Nusileidimas: <b>${hms(p.T)}</b> (${new Date(p.T).toLocaleDateString('lt-LT')}) – po ${((p.T - now) / 60000).toFixed(1)} min.</div>`);
        $('abWvR').innerHTML = lines.join('');
        if (!bad && !bTime && early >= now + 120000) { draft = p; $('abWvS').disabled = false; } else { draft = null; if (!bad) $('abWvR').innerHTML += '<div style="color:#b00">Per mažai laiko – pasirink vėlesnį nusileidimą.</div>'; }
      } catch (e) { $('abWvR').innerHTML = `<span style="color:#b00">${esc(e.message)}</span>`; }
    };
    $('abWvS').onclick = () => {
      if (!draft) return;
      if (!abConfirm(`${draft.auto ? 'Laukti karių ir siųsti' : 'Suplanuoti'} ${draft.legs.length} bangas į ${draft.x}|${draft.y} (${WAVE_T[draft.type]})${draft.auto ? ': skriptas lauks (iki ' + draft.waitH + ' val.), kol visi kariai bus namie, ir tada pats išsiųs' : ', nusileidimas ' + hms(draft.T)}?\n\nNė viena banga nebus išsiųsta, jei trūks bent vieno būrio. Atšaukti galėsi iki pirmo siuntimo.${draft.loop ? `\n\nKAMPANIJA: po kiekvieno ciklo skriptas pats suplanuos kitą (iki ${draft.loop.max || '∞'} ciklų), kol kaimas taps tavo.` : ''}\n\nKarių rezervas: tų kaimų reidai, oazės ir fermų sąrašai stabdomi likus ${draft.hold} val. iki siuntimo.`)) return;
      let a = wavesGet(); if (editId) a = a.filter(q => !(q.id === editId && (q.st === 'laukia' || q.st === 'planuota') && !(q.legs || []).some(l => l.sent)));   // redaguojamas planas pakeičiamas
      a.push({ ...draft, legs: draft.legs.map(l => { const c = { ...l }; delete c.err; delete c.sent; delete c.firing; delete c.rt; return c; }), ...(draft.legs2 ? { legs2: draft.legs2.map(l => { const c = { ...l }; delete c.err; delete c.sent; delete c.firing; delete c.dur; return c; }) } : {}), id: 'w' + Date.now(), st: draft.auto ? 'laukia' : 'planuota', ...(draft.auto ? { autoUntil: Date.now() + draft.waitH * 3600000 } : {}), created: Date.now() }); wavesSet(a); if (draft.auto) GM_setValue('waveAutoNext', 0); draft = null; if (editId) { actLog('BANGOS: planas pakeistas (redaguota)', 'w'); } editId = null; editCyc = null; $('abWvS').disabled = true; $('abWvR').innerHTML = '<b style="color:#060">Suplanuota.</b>'; paintP();
    };
    const setV = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
    setTimeout(() => { const eid = GM_getValue('wvEditId', ''); if (!eid) return; GM_setValue('wvEditId', ''); const p0 = wavesGet().find(x => x.id === eid); if (p0 && document.getElementById('abWv')) loadPlan(p0); }, 0);   // v23.34: redagavimas iš telefono
    const loadPlan = p => {                                                  // plano įkėlimas į formą redagavimui
      editId = p.id; editCyc = p.cyc || null; draft = null; $('abWvS').disabled = true;
      setV($('abWvX1'), p.x); setV($('abWvY1'), p.y); setV($('abWvT'), p.type);
      if ($('abWvC1')) setV($('abWvC1'), p.cat1 || 99); if ($('abWvC2')) setV($('abWvC2'), p.cat2 === 0 ? 0 : (p.cat2 || 99));
      const rd = document.querySelector('input[name=abWvM][value=' + (p.auto ? 'auto' : 'fixed') + ']'); if (rd) { rd.checked = true; rd.dispatchEvent(new Event('change', { bubbles: true })); }
      if (p.auto) setV($('abWvW'), p.waitH || (p.loop && p.loop.waitH) || 12);
      else if (p.T) { const d = new Date(p.T - new Date(p.T).getTimezoneOffset() * 60000); setV($('abWvAt'), d.toISOString().slice(0, 16)); }
      if (p.mid != null) setV($('abWvMs'), p.mid); if (p.hold != null) setV($('abWvH'), p.hold);
      const lp = $('abWvLp'); lp.checked = !!(p.loop && p.loop.on); lp.dispatchEvent(new Event('change', { bubbles: true })); if (p.loop) { setV($('abWvLm'), p.loop.max); $('abWvNs').checked = p.loop.noSiege !== false; }
      const fill = (cid, legs) => { $(cid).innerHTML = ''; for (const l of legs || []) { addLeg(cid); const r = $(cid).lastChild; setV(r.querySelector('select'), l.did); setV(r.querySelector('[data-ms]'), l.off || 0); for (const [u, n] of Object.entries(l.troops || {})) { const i = r.querySelector('[data-u="' + u + '"]'); if (i) setV(i, n === WV_ALL ? 'ALL' : n); } } };
      fill('abWvL', p.legs); fill('abWvL2', p.legs2);
      $('abWvS').disabled = true;
      $('abWvR').innerHTML = '<b style="color:#05a">Redaguojamas planas ' + p.x + '|' + p.y + '.</b> Pakeisk karius, paspausk „1. Apskaičiuoti“ ir „2. Suplanuoti“ – senasis planas bus pakeistas (ciklo numeris išlieka).';
      $('abWv').scrollIntoView && $('abWv').scrollIntoView({ block: 'start' });
    };
    const paintP = () => {
      const a = wavesGet().slice(-8).reverse(), now = Date.now();
      $('abWvP').innerHTML = a.map(p => {
        const w = waveWindow(p), first = w ? w[0] + WAVE_LEAD * 1000 : 0, hs = p.legs.filter(l => !l.sent && l.dur != null).map(l => waveSendAt(p, l) - (p.hold != null ? p.hold : WAVE_HOLD_H) * 3600000);
        return `<div style="border-top:1px solid #ddd;padding:3px 0"><b>${p.x}|${p.y}</b> ${WAVE_T[p.type] || p.type} – ${p.T ? `nusileidimas <b>${hms(p.T)}</b> (${new Date(p.T).toLocaleDateString('lt-LT')})` : `siųsiu, kai kariai namie (laukiu iki ${hms(p.autoUntil)})`} – <b>${p.st}</b>${p.loop && p.loop.on ? ` · <span style="color:#a33">KAMPANIJA ${p.cyc || 1}${p.loop.max ? '/' + p.loop.max : ''}</span>` : ''}${(p.st === 'planuota' || p.st === 'vykdoma') && first ? ` · pirmas siuntimas po ${Math.max(0, Math.round((first - now) / 1000))} s` : ''}${p.note ? ' · ' + esc(p.note) : ''}${(p.st === 'planuota' || p.st === 'vykdoma') && hs.length ? ` · reidai stabdomi nuo ${hms(Math.min(...hs))}${Math.min(...hs) <= now ? ' (jau sustabdyti)' : ''}` : ''}
          <br><span style="color:#555">${p.legs.map(l => `${esc(l.name)} ${Object.entries(l.troops).map(([u, n]) => (n === WV_ALL ? 'VISI' + (l.rt && l.rt[u] != null ? '→' + l.rt[u] : '') : n) + ' ' + u).join(' ')}${l.sent ? ' ✔ ' + hms(l.sentAt) : l.err ? ' ✘ ' + esc(l.err) : ''}`).join(' | ')}</span>
          ${(() => { const nx = GM_getValue('waveAutoNext', 0) || 0, tn = Date.now(), cd = ms => fmtDur(Math.max(0, Math.round(ms / 1000)));
            if (p.st === 'laukia') return `<br><span style="color:#06c">⏱ kita karių patikra po <b>${nx > tn ? cd(nx - tn) : 'kelių sek.'}</b> (tikrinama kas 2,5–4 min.). Radęs visus karius namie, skriptas suplanuoja siuntimą: pirma (ilgiausia) banga išeina po ~${WAVE_LEAD + 45} s, kitos – pagal jų kelionės trukmę.</span>`;
            if (p.st === 'planuota' && p.T) { const L = p.legs.filter(l => !l.sent && !l.err && l.dur != null).map(l => { const at = waveSendAt(p, l); return `${esc(l.name)} išeis po <b>${cd(at - wvNow())}</b> (${hms(at)})`; }); return L.length ? `<br><span style="color:#06c">⏱ ${L.join(' | ')} · nusileidimas ${hms(p.T)}</span>` : ''; }
            return ''; })()}
          ${p.st !== 'planuota' && p.st !== 'vykdoma' && p.st !== 'laukia' ? `<button data-wr="${p.id}" style="margin-left:6px;font-weight:bold">↻ Kartoti${p.legs.some(l => l.sent) && p.legs.some(l => !l.sent) ? ' neišsiųstas' : ''}</button>` : ''}${p.st === 'planuota' || p.st === 'vykdoma' || p.st === 'laukia' ? `<button data-wc="${p.id}" style="margin-left:6px">Atšaukti</button>${(p.st === 'laukia' || p.st === 'planuota') && !p.legs.some(l => l.sent) ? `<button data-we="${p.id}" style="margin-left:6px">✎ Redaguoti</button>` : ''}` : `<button data-wd="${p.id}" style="margin-left:6px">Pašalinti</button>`}</div>`;
      }).join('') || '<span style="color:#666">nėra</span>';
      $('abWvP').querySelectorAll('[data-wc]').forEach(b => { b.onclick = () => { const all = wavesGet(), p = all.find(x => x.id === b.dataset.wc); if (p) { p.st = 'atšaukta'; wavesSet(all); } paintP(); }; });
      $('abWvP').querySelectorAll('[data-we]').forEach(b => { b.onclick = () => { const p = wavesGet().find(x => x.id === b.dataset.we); if (!p) return;
        if (p.op) { try { planEditBegin(p.id); const o = document.getElementById('abOp'); if (o) o.remove(); showOp(); } catch (e) { abAlert(e.message); } return; }   // v23.34: operacija – į Operacijos langą
        loadPlan(p); }; });
      $('abWvP').querySelectorAll('[data-wd]').forEach(b => { b.onclick = () => { wavesSet(wavesGet().filter(x => x.id !== b.dataset.wd)); paintP(); }; });
      $('abWvP').querySelectorAll('[data-wr]').forEach(b => { b.onclick = () => waveRepeat(b.dataset.wr).then(() => paintP()); });
    };
    $('abWvCA').onclick = () => { const all = wavesGet(); let n = 0; for (const q of all) if (q.st === 'planuota' || q.st === 'vykdoma' || q.st === 'laukia') { q.st = 'atšaukta'; q.note = 'atšaukta ranka'; if (q.loop) q.loop = { ...q.loop, on: false }; n++; } wavesSet(all); actLog(`BANGOS: atšaukta ranka (${n} planų)`, 'w'); paintP(); };
    paintP();
    const iv = setInterval(() => { if (!document.getElementById('abWv')) return clearInterval(iv); $('abWvClk').textContent = 'dabar: ' + hms(Date.now()); paintP(); }, 1000);
  }

  // v21.85: STEBETOJAS – „kodel viskas sustojo". Paskutinis produktyvus veiksmas = veliausia is: pastatyta (builtTs), reidas (stats), siuntinys (sentLog).
  const STALL_WARN_H = 3;
  function lastProdTs() {
    let t = GM_getValue('builtTs', 0) || 0;
    try { const st = jget('stats', []); for (const e of st) if (e.ts > t) t = e.ts; } catch (e) {}
    try { const sl = jget('sentLog', []); for (const e of sl) if (e.ts > t) t = e.ts; } catch (e) {}
    try { for (const k of GM_listValues()) if (/^builtAt@/.test(k)) { const v = +GM_getValue(k, 0) || 0; if (v > t) t = v; } } catch (e) {}
    return t;
  }
  function watchAge() {
    const now = Date.now();
    let ws = GM_getValue('watchStart', 0) || 0;
    if (!ws) { ws = now; GM_setValue('watchStart', ws); }
    const last = Math.max(lastProdTs(), ws);
    return (now - last) / 3600000;
  }
  function stalled() {
    try { if (!enabled() || inPause() || onBreakNow() || /^lobby\./.test(location.hostname)) return 0; } catch (e) { return 0; }
    const h = watchAge();
    return h >= STALL_WARN_H ? h : 0;
  }
  let stallBanner = null;
  function refreshStallBanner() {
    const h = stalled();
    if (!h) { if (stallBanner) stallBanner.style.display = 'none'; return; }
    if (Date.now() < (GM_getValue('stallHide', 0) || 0)) { if (stallBanner) stallBanner.style.display = 'none'; return; }
    if (!stallBanner) {
      stallBanner = document.createElement('div');
      stallBanner.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:100001;background:#c00;color:#fff;padding:8px 12px;font:bold 13px sans-serif;text-align:center;box-shadow:0 2px 8px rgba(0,0,0,.4);cursor:pointer';
      stallBanner.onclick = () => { stallBanner.style.display = 'none'; GM_setValue('stallHide', Date.now() + 10 * 60000); };
      document.body.appendChild(stallBanner);
    }
    const last = Math.max(lastProdTs(), GM_getValue('watchStart', 0) || 0);
    stallBanner.textContent = `\u26a0 SKRIPTAS ${h.toFixed(1)} val. nieko nepastate ir nepuole (nuo ${hhmm(last)}). Patikrink: ar skriptas veikia siame puslapyje, ar nepasikeite zaidimo adresai. (spausk – paslepti 10 min.)`;
    stallBanner.style.display = 'block';
    if (Date.now() - (GM_getValue('stallLogTs', 0) || 0) > 30 * 60000) {
      GM_setValue('stallLogTs', Date.now());
      log(`STEBETOJAS: ${h.toFixed(1)} val. be statybu ir reidu (paskutinis ${hhmm(last)}) – galbut skriptas neveikia arba pasikeite adresai`);
    }
  }

  // ---- v23.18: TELEFONO PULTAS. Skriptas kas ~15 s per Firebase (Realtime Database REST) pasiima komandas iš telefono ir kas ~60 s (bei po komandos)
  // įrašo savo būseną. Žaidimo serveris šio ryšio nemato (kitas adresas, GM_xmlhttpRequest). Veikia tik vienas skirtukas – „lyderis“ (rmLead).
  // Duomenys: <db>/p/<raktas>/st (būsena), <db>/p/<raktas>/cmd/<id> (komandos). Raktas – 40 atsitiktinių simbolių; be jo niekas nieko nepasiekia.
  let REMOTE_UI = null;
  const RM_ME = Math.random().toString(36).slice(2, 10);
  const RM_PAGE_DEF = 'https://llauriis.github.io/travian-skriptas/pultas.html';
  const RM_DB_DEF = 'https://travian-pultas-default-rtdb.europe-west1.firebasedatabase.app';   // tavo Firebase projektas „travian-pultas“
  const rmCfg = () => ({ on: !!GM_getValue('rmOn', true), db: String(GM_getValue('rmDb', RM_DB_DEF) || '').trim().replace(/\/+$/, ''), key: String(GM_getValue('rmKey', '') || ''), page: String(GM_getValue('rmPage', '') || RM_PAGE_DEF) });
  const rmNewKey = () => { const a = new Uint8Array(30), s = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'; crypto.getRandomValues(a); return [...a].map(b => s[b % s.length]).join('') + Date.now().toString(36).slice(-6) + 'pk'; };
  const rmLink = c => `${c.page}#db=${encodeURIComponent(c.db)}&k=${encodeURIComponent(c.key)}`;
  function rmReq(method, sub, body) {
    const c = rmCfg();
    return new Promise(res => {
      if (!c.db || !c.key || typeof GM_xmlhttpRequest === 'undefined') return res({ ok: false, status: 0, err: 'nėra nustatymų' });
      try {
        GM_xmlhttpRequest({ method, url: `${c.db}/p/${encodeURIComponent(c.key)}/${sub}.json`, data: body === undefined ? undefined : JSON.stringify(body), headers: { 'Content-Type': 'application/json' }, timeout: 15000,
          onload: r => { let j = null; try { j = JSON.parse(r.responseText); } catch (e) {} res({ ok: r.status >= 200 && r.status < 300, status: r.status, json: j, err: r.status >= 300 ? String(r.responseText || '').slice(0, 120) : '' }); },
          onerror: () => res({ ok: false, status: 0, err: 'tinklo klaida' }), ontimeout: () => res({ ok: false, status: 0, err: 'laikas baigėsi' }) });
      } catch (e) { res({ ok: false, status: 0, err: e.message }); }
    });
  }
  function rmSnapshot() {
    const now = Date.now(), ver = (typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) || '?';
    const vs = ownVillageList(), inc = jget('incoming', {}) || {}, vn = d => ((vs.find(v => String(v.did) === String(d)) || {}).name) || String(d);
    const ls = GM_getValue('lastStatus', null);
    const tr = (jget('trainLog', []) || []).filter(e => now - e.t < 24 * 3600000), t24 = {};
    for (const e of tr) t24[e.u] = (t24[e.u] || 0) + e.n;
    const plans = wavesGet().filter(p => ['laukia', 'planuota', 'vykdoma'].includes(p.st) || now - (p.created || 0) < 24 * 3600000).slice(-12).map(p => {
      const legs = p.legs || [], tg = [...new Set(legs.map(l => `${l.x != null ? l.x : p.x}|${l.y != null ? l.y : p.y}`))];
      return { id: p.id, st: p.st, tg: tg.slice(0, 6), ntg: tg.length, n: legs.length, sent: legs.filter(l => l.sent).length, fake: legs.filter(l => l.fake).length,
        src: [...new Set(legs.map(l => l.name || vn(l.did)))].slice(0, 6), T: p.T || null, op: !!p.op, ed: ['laukia', 'planuota'].includes(p.st) && !legs.some(l => l.sent || l.firing), note: String(p.note || '').slice(0, 200), loop: !!(p.loop && p.loop.on), until: p.autoUntil || null };
    });
    const ev = (jget('actLog', []) || []).slice(-25).reverse().map(e => ({ t: e.e || e.t, v: vn(e.d), s: String(e.s).slice(0, 160), k: e.k || '', n: e.n || 1 }));
    return {
      ts: now, ver, w: W, en: enabled(), lead: RM_ME,
      pause: (() => { try { return inPause() ? 'naktis' : onBreakNow() ? 'pertrauka' : ''; } catch (e) { return ''; } })(),
      st: ls ? { t: String(ls.t || ''), ts: ls.ts || 0, v: vn(ls.d) } : null,
      menu: REMOTE_UI ? REMOTE_UI.snap() : [],
      vils: vs.map(v => { const l = GM_getValue('lastSt@' + v.did, null), a = inc[v.did]; return { did: v.did, name: v.name, x: v.x, y: v.y, role: roleRaw(v.did), st: l ? String(l.t || '').slice(0, 120) : '', sts: l ? l.ts || 0 : 0, inc: a && a > now - 5 * 60000 ? a : 0 }; }),
      inc: Object.entries(inc).filter(([, a]) => a > now - 5 * 60000).map(([d, a]) => ({ v: vn(d), at: a })).sort((a, b) => a.at - b.at),
      t24, plans, ev, tpl: (() => { try { return opTplList(); } catch (e) { return []; } })()
    };
  }
  function rmExec(c) {
    const P0 = 'Telefonas: ';
    if (c.c === 'en') { if (!!c.v !== enabled() && REMOTE_UI) { actLog(P0 + (c.v ? 'START' : 'STOP'), 'w'); REMOTE_UI.b.click(); } return; }
    if (c.c === 'tile' || c.c === 'seg') { const r = REMOTE_UI && REMOTE_UI.press(c); if (r) actLog(P0 + r, 'w'); return; }
    if (c.c === 'role') {
      const ok = ['RESOURCE', 'RESOURCE_START', 'OFF_SCOUT', 'HAMMER'].includes(c.v) && ownVillageList().some(v => String(v.did) === String(c.did));
      if (ok) { roleMapSet(c.did, c.v); log('Kaimo rolė (telefonas):', c.did, c.v); actLog(P0 + 'kaimo ' + ((ownVillageList().find(v => String(v.did) === String(c.did)) || {}).name || c.did) + ' rolė → ' + c.v, 'w'); try { paintHmRef(); } catch (e) {} }
      return;
    }
    if (c.c === 'ping') { if (c.w) { const w = jget('rmWin', null); if (w) { w.ts = Date.now(); jset('rmWin', w); const el = document.getElementById(w.id); if (el) el.dataset.t = String(Date.now()); } } return; }
    if (c.c === 'open' || c.c === 'win' || c.c === 'close') return rmWinCmd(c);
    if (/^op/.test(c.c)) return rmOpCmd(c);
    if (c.c === 'plan') {
      const all = wavesGet(); let n = 0;
      for (const q of all) if ((c.id === '*' || q.id === c.id) && ['planuota', 'vykdoma', 'laukia'].includes(q.st)) { q.st = 'atšaukta'; q.note = 'atšaukta telefonu'; if (q.loop) q.loop = { ...q.loop, on: false }; n++; }
      if (n) { wavesSet(all); actLog(`BANGOS: atšaukta telefonu (${n} planų)`, 'w'); }
    }
  }
  async function rmTick() {
    if (!GM_getValue('rmKey', '')) GM_setValue('rmKey', rmNewKey());     // pirmą kartą – raktas sukuriamas pats
    const c = rmCfg(); if (!c.on || !c.db || !c.key) return;
    const now = Date.now(), ld = GM_getValue('rmLead', null);
    if (ld && ld.id !== RM_ME && now - (ld.ts || 0) < 45000) return;          // kitas skirtukas jau lyderis
    GM_setValue('rmLead', { id: RM_ME, ts: now });
    await new Promise(r => setTimeout(r, 300));
    if ((GM_getValue('rmLead', {}) || {}).id !== RM_ME) return;
    const r = await rmReq('GET', 'cmd');
    GM_setValue('rmLastTry', { ts: Date.now(), ok: r.ok, err: r.err || '' });
    let did = false;
    if (r.ok && r.json && typeof r.json === 'object') {
      const done = jget('rmDone', []) || [];
      const list = Object.entries(r.json).sort((a, b) => ((a[1] || {}).ts || 0) - ((b[1] || {}).ts || 0));
      for (const [id, cm] of list) {
        if (!done.includes(id)) {
          done.push(id); jset('rmDone', done.slice(-200));
          if (cm && cm.ts && Date.now() - cm.ts < 15 * 60000) { GM_setValue('rmFastUntil', Date.now() + (cm.c === 'ping' ? 90000 : 180000)); if (cm.c !== 'ping') { GM_setValue('rmDirty', 1); did = true; } try { await rmExec(cm); } catch (e) { log('Pulto komanda nepavyko:', e.message); } }
        }
        await rmReq('DELETE', 'cmd/' + id);
      }
    }
    await rmWinTick();
    if (did) await new Promise(r2 => setTimeout(r2, 1200));
    const fast = Date.now() < (GM_getValue('rmFastUntil', 0) || 0);
    if (did || GM_getValue('rmDirty', 0) || Date.now() - (GM_getValue('rmPushTs', 0) || 0) > (fast ? 6000 : 55000)) {
      const p = await rmReq('PUT', 'st', rmSnapshot());
      if (p.ok) { GM_setValue('rmPushTs', Date.now()); GM_setValue('rmDirty', 0); }
      GM_setValue('rmLastTry', { ts: Date.now(), ok: p.ok, err: p.err || '' });
    }
  }
  // ---- v23.19: SKRIPTO LANGAI TELEFONE. Telefonas paprašo atidaryti meniu nuorodą → skriptas ją paspaudžia, naują langą (div#ab…) nukopijuoja su dabartinėmis
  // reikšmėmis ir įrašo į <db>/p/<raktas>/win. Kiekvienas lango elementas gauna data-rmid; telefonas atsiunčia „įrašyk šią reikšmę“ / „paspausk šį elementą“
  // – skriptas tai padaro tikrame lange (su input/change įvykiais), todėl veikia VISI langai (bangos, operacija, kariai, fermos…) be atskiro perrašymo.
  let rmIdN = 1, rmWinHtml = '', rmWinPushTs = 0, rmWinSeq = 0, rmReopened = false;
  const rmNote = { dlg: null, toasts: [], err: '' };
  function rmSer(el) {
    const L = [el, ...el.querySelectorAll('*')];
    for (const e of L) if (!e.dataset.rmid) e.dataset.rmid = String(rmIdN++);
    const c = el.cloneNode(true), C = [c, ...c.querySelectorAll('*')];
    const CL = /^(BUTTON|A|INPUT|SELECT|TEXTAREA|LABEL|SUMMARY|OPTION)$/;
    for (let i = 0; i < L.length && i < C.length; i++) {
      const a = L[i], b = C[i];
      if (a.tagName === 'INPUT') { if (/^(checkbox|radio)$/i.test(a.type)) { if (a.checked) b.setAttribute('checked', ''); else b.removeAttribute('checked'); } else b.setAttribute('value', a.value); }
      else if (a.tagName === 'TEXTAREA') b.textContent = a.value;
      else if (a.tagName === 'SELECT') [...b.options].forEach((o, j) => { if (a.options[j] && a.options[j].selected) o.setAttribute('selected', ''); else o.removeAttribute('selected'); });
      if (a.disabled) b.setAttribute('disabled', '');
      if (CL.test(a.tagName) || a.onclick || a.onmousedown || (a.style && a.style.cursor === 'pointer')) b.setAttribute('data-rmc', '1');
    }
    c.querySelectorAll('script').forEach(x => x.remove());
    return c.outerHTML;
  }
  const rmWinEl = () => { const w = jget('rmWin', null); return w && Date.now() - (w.ts || 0) < 10 * 60000 ? document.getElementById(w.id) : null; };
  const rmAbIds = () => new Set([...document.body.children].filter(e => /^ab/.test(e.id || '')).map(e => e.id));
  function rmHookRun(ans, fn) {
    RM_HOOK.until = Date.now() + 60000; RM_HOOK.ans = ans; RM_HOOK.used = false; RM_HOOK.dlg = null; RM_HOOK.toasts = [];
    try { fn(); } catch (e) { RM_HOOK.toasts.push('Klaida: ' + e.message); }
  }
  async function rmWinCmd(c) {
    if (!REMOTE_UI) return;
    rmNote.err = '';
    if (c.c === 'close') { const el = rmWinEl(); if (el) el.remove(); jset('rmWin', null); rmWinHtml = ''; await rmReq('PUT', 'win', null); return; }
    if (c.c === 'open') {
      const it = REMOTE_UI.link(c.tab, c.i); if (!it) { rmNote.err = 'Nuoroda nerasta (meniu pasikeitė)'; return rmWinPush(true); }
      const map = jget('rmWinMap', {}) || {}, key = c.tab + '#' + c.i;
      let el = map[key] ? document.getElementById(map[key]) : null;
      if (c.edit) { try { planEditBegin(c.edit); } catch (e) { rmNote.err = e.message; return rmWinPush(true, c.cid); } if (el) { el.remove(); el = null; } }   // v23.34: plano redagavimas iš telefono
      if (!el) {
        const before = rmAbIds();
        rmHookRun(c.ans, () => it.btn.click());
        await new Promise(r => setTimeout(r, 700));
        el = [...document.body.children].find(e => /^ab/.test(e.id || '') && !before.has(e.id) && e.id !== 'abRm') || (map[key] ? document.getElementById(map[key]) : null);
      }
      try { REMOTE_UI.paint(); } catch (e) {}
      if (!el) { jset('rmWin', null); rmNote.dlg = RM_HOOK.dlg; rmNote.toasts = RM_HOOK.toasts.length ? RM_HOOK.toasts : ['Atlikta: ' + clean(it.btn.textContent).slice(0, 80)]; await rmReq('PUT', 'win', { id: '', title: '', seq: ++rmWinSeq, html: '', ts: Date.now(), dlg: rmNote.dlg ? { ...rmNote.dlg, cid: c.cid || '' } : null, toasts: rmNote.toasts, cid: c.cid || '' }); GM_setValue('rmDirty', 1); return; }
      map[key] = el.id; jset('rmWinMap', map);
      el.dataset.rmwin = '1'; el.dataset.t = String(Date.now());
      jset('rmWin', { id: el.id, tab: c.tab, i: c.i, title: (it.label || splitTitle(it.btn.textContent)), ts: Date.now(), me: RM_ME });
      rmNote.dlg = RM_HOOK.dlg ? { ...RM_HOOK.dlg, cid: c.cid || '' } : null; rmNote.toasts = RM_HOOK.toasts.slice();
      return rmWinPush(true, c.cid);
    }
    // c.c === 'win': reikšmės ir paspaudimas atidarytame lange
    const el = rmWinEl(); if (!el) { rmNote.err = 'Langas kompiuteryje užsidarė – atidaryk iš naujo'; return rmWinPush(true, c.cid); }
    const w = jget('rmWin', null); w.ts = Date.now(); jset('rmWin', w); el.dataset.t = String(Date.now());
    const byDesc = d => {                                                  // elementas perpieštas (pvz. kas sekundę) – ieškom pagal žymę, data-* / name / id ir tekstą
      if (!d || !d.g || !/^[A-Z0-9]+$/.test(d.g)) return null;
      const path = e => { const o = []; for (let q = e.parentElement; q && q !== el && o.length < 6; q = q.parentElement) for (const k of ['i', 'j', 'cy']) if (q.dataset && q.dataset[k] != null) o.push(k + '=' + q.dataset[k]); return o.join('/'); };   // v23.31: vieta (kuris taikinys / banga)
      const c = [...el.querySelectorAll(d.g)].filter(e => Object.entries(d.a || {}).every(([k, v]) => e.getAttribute(k) === v) && (!d.x || (e.textContent || '').trim().slice(0, 60) === d.x) && (d.p == null || path(e) === d.p));
      return c.length === 1 || (c.length > 1 && d.a && Object.keys(d.a).length) ? c[0] : null;
    };
    const find = (id, d) => el.querySelector(`[data-rmid="${String(id).replace(/[^\d]/g, '')}"]`) || (el.dataset.rmid === String(id) ? el : null) || byDesc(d);
    let miss = 0;
    for (const [id, v, d] of c.sets || []) {
      const t = find(id, d); if (!t) { miss++; continue; }
      if (t.tagName === 'INPUT' && /^(checkbox|radio)$/i.test(t.type)) { if (t.checked !== !!v) t.click(); continue; }
      t.value = v; t.dispatchEvent(new Event('input', { bubbles: true })); t.dispatchEvent(new Event('change', { bubbles: true }));
    }
    RM_HOOK.dlg = null; RM_HOOK.toasts = [];
    if (c.click != null) {
      const t = find(c.click, c.d);
      if (!t) miss++;
      else rmHookRun(c.ans, () => { if (typeof t.click === 'function') t.click(); else t.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
    }
    if (miss) rmNote.err = 'Langas spėjo pasikeisti – pažiūrėk ir paspausk dar kartą';
    await new Promise(r => setTimeout(r, 600));
    if (!document.getElementById(w.id)) { jset('rmWin', null); }               // langą uždarė jo paties mygtukas
    rmNote.dlg = RM_HOOK.dlg ? { ...RM_HOOK.dlg, cid: c.cid || '' } : null; rmNote.toasts = RM_HOOK.toasts.slice();
    try { REMOTE_UI.paint(); } catch (e) {}
    return rmWinPush(true, c.cid);
  }
  const splitTitle = t => clean(t).split(/[:(–]/)[0].trim();
  async function rmWinPush(force, cid) {
    const w = jget('rmWin', null), el = rmWinEl();
    const html = el ? rmSer(el) : '';
    const extra = rmNote.dlg || rmNote.toasts.length || rmNote.err;
    if (!force && html === rmWinHtml && !extra) return;
    if (!force && Date.now() - rmWinPushTs < 3000) return;
    const body = { id: el ? el.id : '', title: w ? w.title || '' : '', seq: ++rmWinSeq, html: html.length > 900000 ? html.slice(0, 900000) : html, ts: Date.now(), cid: cid || '', dlg: rmNote.dlg, toasts: rmNote.toasts, err: rmNote.err || (w && !el ? 'Langas kompiuteryje užsidarė' : '') };
    const r = await rmReq('PUT', 'win', body);
    if (r.ok) { rmWinHtml = html; rmWinPushTs = Date.now(); rmNote.dlg = null; rmNote.toasts = []; rmNote.err = ''; }
  }
  async function rmWinTick() {
    const w = jget('rmWin', null); if (!w) return;
    if (Date.now() - (w.ts || 0) > 10 * 60000) { jset('rmWin', null); return; }
    if (!document.getElementById(w.id) && w.me !== RM_ME && !rmReopened && REMOTE_UI) {   // puslapis persikrovė – langą atidarom vėl (vieną kartą šiame puslapyje)
      rmReopened = true; w.me = RM_ME; jset('rmWin', w); const it = REMOTE_UI.link(w.tab, w.i);
      if (it) { rmHookRun(undefined, () => it.btn.click()); await new Promise(r => setTimeout(r, 700)); const el = document.getElementById(w.id); if (el) { el.dataset.rmwin = '1'; el.dataset.t = String(Date.now()); } }
    }
    await rmWinPush(false);
  }
  // v23.21: telefono Operacijos forma – atsakymai į <db>/p/<raktas>/opq
  async function rmOpCmd(c) {
    const out = { cid: c.cid || '', ts: Date.now(), kind: c.c, ok: true, msg: '', data: null };
    try {
      if (c.c === 'opInit') {
        const farms = Object.values(jget('farms', {}) || {}), pl = {};
        for (const f of farms) if (f.player && !isMyAlly(f)) { const k = plKey(f.player); const o = pl[k] = pl[k] || { n: f.player, a: f.ally || '', v: 0, pop: 0 }; o.v++; o.pop += +((f.hist && f.hist.length ? f.hist[f.hist.length - 1][1] : f.pop) || 0); }
        out.data = { players: Object.values(pl).sort((a, b) => b.pop - a.pop).slice(0, 400), tpl: opTplList(), vils: ownVillageList().map(v => ({ did: String(v.did), name: v.name, x: v.x, y: v.y })), hero: String(GM_getValue('heroHomeDid', '') || ''), form: jget('opForm', {}) || {} };
      } else if (c.c === 'opFind') {
        const key = plKey(c.p || ''), farms = Object.values(jget('farms', {}) || {});
        const found = key ? farms.filter(f => plKey(f.player) === key) : [];
        const extra = [...String(c.xy || '').matchAll(/(-?\d+)\s*[|;, ]\s*(-?\d+)/g)].map(m => ({ x: +m[1], y: +m[2] }));
        const all = [...found.map(f => ({ x: f.x, y: f.y, name: f.name, player: f.player, ally: f.ally, aid: f.aid, pop: (f.hist && f.hist.length ? f.hist[f.hist.length - 1][1] : f.pop) || 0 })), ...extra.map(e => { const f = farms.find(q => q.x === e.x && q.y === e.y) || {}; return { x: e.x, y: e.y, name: f.name || (e.x + '|' + e.y), player: f.player, ally: f.ally, aid: f.aid, pop: f.pop || 0 }; })];
        const uniq = []; for (const t of all) if (!uniq.some(u => u.x === t.x && u.y === t.y)) uniq.push({ ...t, mode: 'ne', bad: isMyAlly(t) });
        out.data = uniq.sort((a, b) => b.pop - a.pop); if (!uniq.length) { out.ok = false; out.msg = 'Šio žaidėjo kaimų skripto žemėlapio duomenyse nėra – įrašyk koordinates.'; }
      } else if (c.c === 'opLoad') { const t = opTplGet().find(q => q.id === c.id); if (!t) throw new Error('šablonas nerastas'); out.data = t.cfg;
      } else if (c.c === 'opSave') { if (!c.name) throw new Error('nėra pavadinimo'); const t = opTplSave(String(c.name).slice(0, 60), c.cfg || {}); out.msg = `Šablonas „${t.name}“ išsaugotas`; out.data = opTplList(); actLog(`Telefonas: išsaugotas operacijos šablonas „${t.name}“`, 'w');
      } else if (c.c === 'opDel') { jset('opTpl', opTplGet().filter(q => q.id !== c.id)); out.data = opTplList(); out.msg = 'Šablonas ištrintas';
      } else if (c.c === 'opRun') {
        let cfg = c.cfg; if (c.id) { const t = opTplGet().find(q => q.id === c.id); if (!t) throw new Error('šablonas nerastas'); cfg = { ...t.cfg }; }
        if (c.w) cfg = { ...cfg, w: c.w };
        const r = opLaunchAuto(cfg || {}); jset('opForm', cfg);
        out.msg = `Paruošta: ${r.p.legs.filter(l => l.fake).length} fake + ${r.p.legs.filter(l => !l.fake).length} tikrų bangų${r.p.opc ? `, ciklų ${r.p.loop.max}` : ''}. Siųs, kai visi kariai bus namie (iki ${hms(r.p.autoUntil)}).`;
        out.data = { fakes: r.fakes, id: r.p.id }; actLog('Telefonas: paleista operacija „' + r.p.opName + '“', 'w');
      }
    } catch (e) { out.ok = false; out.msg = e.message; }
    GM_setValue('rmDirty', 1);
    await rmReq('PUT', 'opq', out);
  }
  function remoteInit() {
    const go = () => { rmTick().catch(() => {}).then(() => setTimeout(go, Date.now() < (GM_getValue('rmFastUntil', 0) || 0) ? rand(1500, 2500) : rand(13000, 18000))); };
    setTimeout(go, rand(1500, 3500));
    addEventListener('beforeunload', () => { try { const l = GM_getValue('rmLead', null); if (l && l.id === RM_ME) GM_setValue('rmLead', null); } catch (e) {} });
  }
  function showRemote() {
    const old = document.getElementById('abRm'); if (old) { old.remove(); return; }
    const c = rmCfg(); if (!c.key) { GM_setValue('rmKey', rmNewKey()); }
    const d = document.createElement('div'); d.id = 'abRm';
    d.style.cssText = 'position:fixed;top:60px;left:50%;transform:translateX(-50%);z-index:100002;width:520px;max-width:calc(100vw - 20px);background:#fff;color:#222;border-radius:10px;box-shadow:0 4px 20px #0008;font:13px sans-serif;padding:14px';
    const paint = () => {
      const k = rmCfg(), lt = GM_getValue('rmLastTry', null), ld = GM_getValue('rmLead', null), pu = GM_getValue('rmPushTs', 0) || 0;
      const esc = s => String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
      d.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center"><b style="font-size:15px">📱 Telefono pultas</b><span id="abRmX" style="cursor:pointer;font-size:18px">✕</span></div>
        <div style="margin:10px 0 4px">Firebase duomenų bazės adresas:</div>
        <input id="abRmDb" style="width:100%;box-sizing:border-box;padding:6px" placeholder="https://travian-pultas-default-rtdb.europe-west1.firebasedatabase.app" value="${esc(k.db)}">
        <div style="margin:10px 0 4px">Pulto puslapis:</div>
        <input id="abRmPg" style="width:100%;box-sizing:border-box;padding:6px" value="${esc(k.page)}">
        <div style="margin:10px 0 4px">Slaptas raktas: <code style="font-size:11px">${esc(k.key.slice(0, 6))}…${esc(k.key.slice(-4))}</code> <button id="abRmNk" style="font-size:11px">Naujas raktas</button></div>
        <label style="display:block;margin:10px 0"><input type="checkbox" id="abRmOn" ${k.on ? 'checked' : ''}> <b>Įjungta</b> – skriptas klauso telefono</label>
        <div style="display:flex;gap:6px;flex-wrap:wrap"><button id="abRmSv" style="padding:6px 12px;font-weight:bold">Išsaugoti</button><button id="abRmT" style="padding:6px 12px">Tikrinti ryšį</button><button id="abRmCp" style="padding:6px 12px">Kopijuoti telefono nuorodą</button></div>
        <div id="abRmMsg" style="margin-top:10px;color:#555;font-size:12px;line-height:1.5">${lt ? `Paskutinis bandymas ${hhmm(lt.ts)}: ${lt.ok ? '<b style="color:#060">ryšys yra</b>' : '<b style="color:#a00">nepavyko</b> ' + esc(lt.err)}` : 'Dar nebandyta.'}<br>Būsena išsiųsta: ${pu ? hhmm(pu) : '—'} · lyderis: ${ld && ld.id === RM_ME ? 'šis skirtukas' : ld ? 'kitas skirtukas' : '—'}</div>
        <div style="margin-top:8px;font-size:11px;color:#777">Nuorodą atsidaryk telefone (pvz. nusiųsk sau žinute) ir pridėk prie pradžios ekrano. Nuorodoje yra raktas – niekam jos nerodyk. Pakeitus raktą sena nuoroda nebeveiks.</div>`;
      const $ = id => d.querySelector('#' + id);
      const save = () => { GM_setValue('rmDb', $('abRmDb').value.trim().replace(/\/+$/, '')); GM_setValue('rmPage', $('abRmPg').value.trim() || RM_PAGE_DEF); GM_setValue('rmOn', $('abRmOn').checked); GM_setValue('rmDirty', 1); };
      $('abRmX').onclick = () => d.remove();
      $('abRmSv').onclick = () => { save(); paint(); };
      $('abRmNk').onclick = () => { if (abConfirm('Sukurti naują raktą? Sena telefono nuoroda nebeveiks.')) { save(); GM_setValue('rmKey', rmNewKey()); paint(); } };
      $('abRmT').onclick = async () => { save(); $('abRmMsg').textContent = 'Tikrinu…'; const r = await rmReq('PUT', 'st', rmSnapshot()); GM_setValue('rmLastTry', { ts: Date.now(), ok: r.ok, err: r.err || '' }); if (r.ok) GM_setValue('rmPushTs', Date.now()); paint(); };
      $('abRmCp').onclick = async () => { save(); const l = rmLink(rmCfg()); try { await navigator.clipboard.writeText(l); $('abRmMsg').innerHTML = '<b style="color:#060">Nukopijuota.</b> Įklijuok ir nusiųsk sau į telefoną.'; } catch (e) { abPrompt('Nukopijuok šią nuorodą:', l); } };
    };
    paint(); document.body.appendChild(d);
  }

  function addUI() {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:fixed;bottom:10px;left:10px;z-index:99999;font:12px sans-serif';
    const b = document.createElement('button');
    const paint = () => {
      const ver = (typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) || '?';
      b.textContent = (enabled() ? '■ STOP' : '▶ START') + '  v' + ver;
      b.title = enabled() ? 'Skriptas veikia – spausk sustabdyti' : 'Skriptas sustabdytas – spausk paleisti';
      b.style.background = enabled() ? '#a33' : '#3a3';
    };
    b.style.cssText = 'padding:6px 12px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;font-size:13px';
    b.onclick = () => { GM_setValue('enabled', !enabled()); GM_setValue('pending', 'null'); GM_setValue('chore', ''); GM_setValue('sessEnd', 0); GM_setValue('breakEnd', 0);
      if (enabled()) GM_setValue('awakeUntil', Date.now() + rand(...MANUAL_AWAKE_H) * 3600 * 1000);   // įjungei ranka – naktis nesvarbu, nauja sesija iškart
      paint();
      if (enabled()) navTo('/dorf1.php');
      else { setStatus('SUSTABDYTA'); log('Skriptas sustabdytas mygtuku STOP'); location.reload(); }   // perkrovus – visi laikmačiai dingsta, skriptas nieko nedaro
    };
    paint();
    try { refreshStallBanner(); setInterval(refreshStallBanner, 60000); } catch (e) {}
    // STATYBOS (laukai + pastatai) atskirai nuo viso skripto: išjungus – nieko nekelia, resursai lieka kariams (karo režimas)
    const bB = document.createElement('button');
    const paintB = () => { const on = GM_getValue('buildOn', true); bB.textContent = on ? 'Statybos: ĮJUNGTOS (spausk – karo režimas)' : 'Statybos: IŠJUNGTOS – karo režimas, resursai kariams'; bB.style.background = on ? '#4a4' : '#c60'; };
    bB.style.cssText = 'padding:5px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:12px';
    bB.onclick = () => { GM_setValue('buildOn', !GM_getValue('buildOn', true)); for (const v of allVillages()) GM_setValue('trainNext@' + v, 0); log('Statybos:', GM_getValue('buildOn', true) ? 'įjungtos' : 'IŠJUNGTOS (karo režimas)'); paintB(); };
    paintB();
    const bD = document.createElement('button');
    const paintD = () => { const on = GM_getValue('defRaid', true); bD.textContent = on ? 'Gynėjai reiduose: LEIDŽIAMA (legion., pretor.)' : 'Gynėjai reiduose: DRAUDŽIAMA – visi gynėjai namie'; bD.style.background = on ? '#46a' : '#c60';
      bD.title = 'Ar legionieriai ir pretorionai (gynybos kariai) gali eiti į reidus. Artėjant puolimui jie bet kuriuo atveju lieka namie.'; };
    bD.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px';
    bD.onclick = () => { GM_setValue('defRaid', !GM_getValue('defRaid', true)); log('Gynėjai reiduose:', GM_getValue('defRaid', true) ? 'leidžiama' : 'DRAUDŽIAMA'); paintD(); };
    paintD();
    const b2 = document.createElement('button');
    const paint2 = () => {
      const on = GM_getValue('heroAutoRes', true);
      b2.textContent = on ? 'Hero resursai: AUTO' : 'Hero resursai: RANKINIS';
      b2.style.background = on ? '#46a' : '#777';
    };
    b2.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px';
    b2.onclick = () => { GM_setValue('heroAutoRes', !GM_getValue('heroAutoRes', true)); paint2(); };
    paint2();
    // Karžygio taškų režimas (kiekvieną lygį gaunami 4 taškai): ATACK – visi 4 į jėgą; DEFF – 1 į jėgą + 3 į resursų gamybą
    const bHS = document.createElement('button');                         // v23.13: šalmų keitimas treniruojant
    const paintHS = () => { bHS.textContent = 'Šalmai treniruojant: ' + (helmOn() ? 'ĮJUNGTA (kareivinių / arklidės šalmas užsakymui, po to – nuolatinis)' : 'IŠJUNGTA'); bHS.style.background = helmOn() ? '#2a8' : '#777'; };
    bHS.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px';
    bHS.onclick = () => { GM_setValue('helmSwap', !helmOn()); paintHS(); };
    paintHS();
    const bHP = document.createElement('button');
    const paintHP = () => {
      const m = GM_getValue('heroPtsMode', HERO_FIGHT ? 'atack' : 'deff');
      bHP.textContent = m === 'deff' ? 'Karžygio taškai: DEFF (1 jėga + 3 resursai)' : 'Karžygio taškai: ATACK (visi 4 → jėga)';
      bHP.style.background = m === 'deff' ? '#2a8' : '#c43';
    };
    bHP.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px';
    bHP.onclick = () => { const m = GM_getValue('heroPtsMode', HERO_FIGHT ? 'atack' : 'deff') === 'deff' ? 'atack' : 'deff'; GM_setValue('heroPtsMode', m); log('Karžygio taškų režimas:', m === 'deff' ? 'DEFF (1 jėga + 3 resursai)' : 'ATACK (visi 4 → jėga)'); paintHP(); };
    paintHP();
    statusEl = document.createElement('div');
    statusEl.style.cssText = 'background:#000c;color:#fff;padding:3px 7px;margin-top:3px;border-radius:4px;max-width:330px;min-width:170px;overflow:hidden;cursor:pointer;font-size:11px;line-height:1.35';
    // v21.93: būsenos eilutė visada užpildyta – paskutinė būsena saugoma (pergyvena puslapio perkrovimą), rodo kiek laiko prieš tai; spausk – paskutiniai 6 veiksmai
    let stExp = false;
    paintStatus = () => {
      const ls = GM_getValue('lastStatus', null), ago = ls ? Math.max(0, Math.round((Date.now() - ls.ts) / 1000)) : null;
      const agoT = ago == null ? '' : ago < 90 ? ago + ' s' : ago < 5400 ? Math.round(ago / 60) + ' min.' : (ago / 3600).toFixed(1) + ' val.';
      let txt, col;
      if (!enabled()) { txt = 'SUSTABDYTA – spausk START'; col = '#c66'; }
      else if (waveBusy()) { txt = 'bangos langas – ruošiuosi siuntimui'; col = '#e94'; }
      else if (ls) { txt = `[${ls.r} #${ls.d}] ${ls.t}`; col = ago < 300 ? '#4c4' : ago < 1200 ? '#ec4' : '#e55'; }
      else { txt = 'laukiu pirmo veiksmo…'; col = '#999'; }
      statusEl.innerHTML = '';
      const d = document.createElement('div'); d.style.cssText = stExp ? '' : 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis';
      const dot = document.createElement('span'); dot.textContent = '● '; dot.style.color = col;
      d.append(dot, txt + (agoT && ls && enabled() && !waveBusy() ? '  · prieš ' + agoT : ''));
      statusEl.append(d); statusEl.title = txt;
      if (stExp) for (const e of (jget('actLog', []) || []).slice(-6).reverse()) { const x = document.createElement('div'); x.style.cssText = 'color:#ccc;font-size:10px;border-top:1px solid #444;margin-top:2px'; x.textContent = hhmm(e.t) + ' ' + String(e.s).slice(0, 110); statusEl.append(x); }
    };
    statusEl.onclick = () => { stExp = !stExp; paintStatus(); };
    paintStatus(); setInterval(paintStatus, 4000);
    const b3 = document.createElement('button');
    const paint3 = () => {
      const on = GM_getValue('videoBoost', true);
      b3.textContent = on ? 'Reklamos pagreitis: ĮJUNGTAS' : 'Reklamos pagreitis: IŠJUNGTAS';
      b3.style.background = on ? '#a6a' : '#777';
    };
    b3.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px';
    b3.onclick = () => { GM_setValue('videoBoost', !GM_getValue('videoBoost', true)); paint3(); };
    paint3();
    const b4 = document.createElement('button');
    const modes = ['off', 'test', 'on'];
    const paint4 = () => {
      const m = GM_getValue('oasisMode', 'on');
      const note = GM_getValue('oasisNote', '');
      const master = GM_getValue('raidOas', true) !== false;
      b4.textContent = (m === 'on' ? 'Herojus → oazės su gyvūnais: ĮJUNGTA' : m === 'test' ? 'Herojus → oazės su gyvūnais: BANDYMAS (tik rodo, nesiunčia)' : 'Herojus → oazės su gyvūnais: IŠJUNGTA')
        + (m !== 'off' && !master ? ' – NEVEIKIA, nes „Visi oazių reidai“ IŠJUNGTI' : m !== 'off' && note ? ' – paskutinė paieška: ' + note : '');
      b4.style.background = m === 'off' || !master ? '#777' : m === 'on' ? '#b52' : '#a80';
      b4.title = 'Herojus vienas (ar su pėstininkų armija) puola laisvas oazes, kuriose yra gyvūnų – dėl patirties, resursų ir narvų.\nĮJUNGTA – siunčia; BANDYMAS – tik parašo, ką būtų daręs; IŠJUNGTA – nesiunčia.\nSpaudžiant keičiasi: išjungta → bandymas → įjungta.\nVeikia tik kai „Visi oazių reidai“ ĮJUNGTI.';
    };
    b4.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px';
    b4.onclick = () => { const m = GM_getValue('oasisMode', 'on'); GM_setValue('oasisMode', modes[(modes.indexOf(m) + 1) % 3]); GM_setValue('oasisNext', 0); paint4(); };
    paint4();
    const bMM = document.createElement('button');
    const paintMM = () => { const m = mktMode(); bMM.textContent = m === 'on' ? 'Turgavietė: ĮJUNGTA (siuntimai + prekyba)' : m === 'send' ? 'Turgavietė: TIK SIUNTIMAI (be prekybos)' : 'Turgavietė: IŠJUNGTA'; bMM.style.background = m === 'on' ? '#2a7' : m === 'send' ? '#c80' : '#a44'; };
    bMM.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px';
    bMM.onclick = () => { const n = { on: 'send', send: 'off', off: 'on' }[mktMode()]; GM_setValue('mktMode', n); for (const k of ['tradeNext', 'supplyNext', 'drainNext', 'ovfNext', 'shipNext', 'marketNext', 'cropBuyNext']) vset(k, 0); GM_setValue('npcNext', 0); log('Turgavietė:', n === 'on' ? 'ĮJUNGTA' : n === 'send' ? 'tik siuntimai' : 'IŠJUNGTA'); paintMM(); };
    paintMM();
    const mkRaidBtn = (key, nameOn, nameOff, col) => {
      const b = document.createElement('button');
      const paint = () => { const on = GM_getValue(key, true) !== false; b.textContent = (on ? nameOn : nameOff); b.style.background = on ? col : '#777'; };
      b.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px';
      b.onclick = () => { const on = GM_getValue(key, true) !== false; GM_setValue(key, !on); log(nameOn.split(':')[0] + ':', on ? 'IŠJUNGTA' : 'ĮJUNGTA'); paint(); };
      paint(); return b;
    };
    const bEO = document.createElement('button');
    const paintEO = () => { const on = emptyOn(), master = GM_getValue('raidOas', true) !== false; bEO.textContent = (on ? 'Kariai → tuščios oazės (be gyvūnų): ĮJUNGTA' : 'Kariai → tuščios oazės (be gyvūnų): IŠJUNGTA – legionieriai tik valo gyvūnus') + (on && !master ? ' – NEVEIKIA, nes „Visi oazių reidai“ IŠJUNGTI' : ''); bEO.style.background = on && master ? '#486' : '#777';
      bEO.title = 'Legionieriai ir Imperatoriaus raiteliai plėšia laisvas oazes, kuriose NĖRA gyvūnų (oazė kaupia resursus, gynėjų nėra – nuostolių nėra).\nIŠJUNGUS – legionieriai naudojami tik gyvūnų valymui iš oazių.\nVeikia tik kai „Visi oazių reidai“ ĮJUNGTI.'; };
    bEO.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px';
    bEO.onclick = () => { GM_setValue('emptyRaid', !emptyOn()); for (const k of ['flNext', 'eoNext', 'eiOaNext', 'legArmyNext']) vset(k, 0); log('Tuščių oazių reidai:', emptyOn() ? 'ĮJUNGTI' : 'IŠJUNGTI'); paintEO(); };
    paintEO();
    const bRO = mkRaidBtn('raidOas', 'Visi oazių reidai (pagrindinis jungiklis): ĮJUNGTI', 'Visi oazių reidai (pagrindinis jungiklis): IŠJUNGTI – į oazes nesiunčiama nieko', '#486');
    bRO.title = 'PAGRINDINIS oazių jungiklis. IŠJUNGUS į oazes nesiunčiamas niekas: nei herojus, nei kariai į tuščias oazes, nei armija gyvūnams valyti.\nĮJUNGUS – veikia pagal kitus du mygtukus („Herojus → oazės su gyvūnais“ ir „Kariai → tuščios oazės“).';
    { const o = bRO.onclick; bRO.onclick = () => { o(); try { paint4(); paintEO(); } catch (e) {} }; }
    const bRV = mkRaidBtn('raidVil', 'Kariai → kitų žaidėjų kaimai (fermos): ĮJUNGTA', 'Kariai → kitų žaidėjų kaimai (fermos): IŠJUNGTA', '#846');
    bRV.title = 'Reidai į kitų žaidėjų kaimus (fermas, „Fermos“ mygtukas) ir žaidimo fermų sąrašus. Oazių tai neliečia.';
    const bVF = document.createElement('button');
    const paintVF = () => { const on = VL_FULL(); bVF.textContent = on ? 'Fermų sąrašas (kitų kaimai): PILNAS kas val. – visi taikiniai' : 'Fermų sąrašas (kitų kaimai): skripto atranka – tik saugūs'; bVF.style.background = on ? '#a60' : '#777';
      bVF.title = 'Kaip siunčiamas žaidimo fermų sąrašas (kitų žaidėjų kaimai):\nPILNAS – kas valandą siunčiami visi aktyvūs taikiniai, nuostolingi išjungiami automatiškai;\nATRANKA – skriptas siunčia tik tuos, kurie pastaruoju metu buvo saugūs ir pelningi.'; };
    bVF.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px';
    bVF.onclick = () => { GM_setValue('vlFull', !VL_FULL()); vset('vlNext', 0); log('Kaimų sąrašas:', VL_FULL() ? 'PILNAS kas val.' : 'skripto atranka'); paintVF(); };
    paintVF();
    const bGC = document.createElement('button');
    const paintGC = () => { const on = goldOn(); bGC.textContent = on ? 'Aukso klubas: YRA – reidai siunčiami per žaidimo fermų sąrašus' : 'Aukso klubas: NĖRA – reidai siunčiami po vieną per susibūrimo vietą'; bGC.style.background = on ? '#b8860b' : '#777';
      bGC.title = 'Pažymėk, ar paskyroje nupirktas Aukso klubas. Jis duoda fermų sąrašus – tada skriptas tuščias oazes ir fermas siunčia per juos (greičiau, mažiau puslapių).\nBe Aukso klubo kiekvienas reidas siunčiamas atskirai.'; };
    bGC.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px';
    bGC.onclick = () => { GM_setValue('goldClub', !goldOn()); for (const k of ['flNext', 'eoNext', 'eiOaNext', 'vlNext', 'legArmyNext']) vset(k, 0); paintGC(); };
    paintGC();
    const bSA = document.createElement('button');
    const paintSA = () => { const on = GM_getValue('smithAuto', true); bSA.textContent = on ? 'Kalvė: AUTO (kartą per parą, jei apsimoka)' : 'Kalvė: auto IŠJUNGTA (tik pagal „Kariai“)'; bSA.style.background = on ? '#486' : '#777'; };
    bSA.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px';
    bSA.onclick = () => { GM_setValue('smithAuto', !GM_getValue('smithAuto', true)); vset('smithAutoNext', 0); log('Kalvės automatas:', GM_getValue('smithAuto', true) ? 'ĮJUNGTAS' : 'IŠJUNGTAS'); paintSA(); };
    paintSA();
    const b5 = document.createElement('button');
    const paint5 = () => {
      const left = (GM_getValue('rushUntil', 0) || 0) - Date.now();
      const sn = (GM_getValue('shortNightUntil', 0) || 0) > Date.now();
      b5.textContent = left > 0 ? `Skubus režimas: dar ${Math.floor(left / 3600000)} val. ${Math.floor((left % 3600000) / 60000)} min.` + (sn ? `, naktis ${SHORT_NIGHT_H} val.` : '') + ' (spausk – nutraukti)' : `Skubus režimas (naktis tik ${SHORT_NIGHT_H} val.)`;
      b5.style.background = left > 0 ? '#c33' : '#357';
    };
    b5.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px';
    b5.onclick = () => {
      if ((GM_getValue('rushUntil', 0) || 0) > Date.now()) { GM_setValue('rushUntil', 0); GM_setValue('shortNightUntil', 0); GM_setValue('pauseW', 'null'); paint5(); return; }
      GM_setValue('rushUntil', Date.now() + RUSH_HOURS * 3600000);
      GM_setValue('shortNightUntil', Date.now() + 30 * 3600000);      // artimiausia naktis – tik SHORT_NIGHT_H val.
      GM_setValue('pauseW', 'null');
      GM_setValue('awakeUntil', Date.now() + RUSH_HOURS * 3600000);
      GM_setValue('enabled', true); GM_setValue('pending', 'null'); GM_setValue('chore', '');
      GM_setValue('sessEnd', 0); GM_setValue('breakEnd', 0);
      navTo('/dorf1.php');
    };
    paint5();
    const bNA = document.createElement('button');                      // v22.11
    const paintNA = () => { const on = nightArmyOn(); bNA.textContent = on ? 'Naktį kariai iš visų resursų (Hammer / OFF): ĮJUNGTA' : 'Naktį kariai iš visų resursų (Hammer / OFF): IŠJUNGTA'; bNA.style.background = on ? '#a63' : '#777'; };
    bNA.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px';
    bNA.title = 'Kai kurias naktis (1–2 taip, 1–2 ne) skriptas trumpam atsikelia ne kietos nakties (02:30–06:30) metu ir HAMMER bei OFF kaimuose išleidžia visus resursus kariams. Kiti kaimai ir kiti darbai naktį neliečiami.';
    const bPN = document.createElement('button');                        // v22.78
    const paintPN = () => { const on = preNightOn(); bPN.textContent = on ? 'Prieš naktį – kariai iš visų resursų VISUOSE kaimuose: ĮJUNGTA' : 'Prieš naktį – kariai iš visų resursų visuose kaimuose: IŠJUNGTA'; bPN.style.background = on ? '#335' : '#777'; };
    bPN.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px';
    bPN.title = 'Likus ~45 min. iki nakties pauzės skriptas apeina visus kaimus su Kareivinėmis ir kiekviename užsako karius iš visų resursų (DEF – legionieriai, HAMMER – pagal jo taisykles). Pauzė palaukia, kol ratas baigtas (iki 30 min.).';
    bPN.onclick = () => { GM_setValue('preNightOn', !preNightOn()); paintPN(); };
    paintPN();
    const bOR = document.createElement('button');                        // v22.82
    const paintOR = () => { const on = offRecvOn(); bOR.textContent = on ? 'OFF kaimas gauna resursų, kai HAMMER eilės pilnos: ĮJUNGTA' : 'OFF kaimas gauna resursų, kai HAMMER eilės pilnos: IŠJUNGTA'; bOR.style.background = on ? '#335' : '#777'; };
    bOR.style.cssText = bPN.style.cssText;
    bOR.title = 'Kai visų HAMMER Kareivinių ir Arklidės eilės pilnos (20 val.), perteklius siunčiamas į OFF kaimą, o šis gamina Imperatoriaus raitelius ir legionierius (eilės iki 20 val.). HAMMER visada turi pirmenybę.';
    bOR.onclick = () => { GM_setValue('offRecv', !offRecvOn()); paintOR(); };
    paintOR();
    bNA.onclick = () => { GM_setValue('nightArmy', nightArmyOn() ? '' : '1'); GM_setValue('pauseW', 'null'); log('Nakties kariai:', nightArmyOn() ? 'ĮJUNGTA' : 'IŠJUNGTA'); paintNA(); };
    paintNA();
    const bEm = document.createElement('button');                      // v22.26: avarinis režimas – matomas šalia STOP/START
    const paintEm = () => {
      const u = GM_getValue('emergUntil', 0) || 0, now = Date.now();
      if (u && u <= now) { GM_setValue('emergUntil', 0); actLog('AVARINIS režimas baigėsi (24 val.) – grįžtu prie įprasto darbo', 'w'); }
      if (emergOn()) { const m = Math.max(0, Math.round((u - now) / 60000)); bEm.textContent = `🚨 AVARINIS ${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; bEm.style.background = '#c00'; }
      else { bEm.textContent = '🚨 Avarinis'; bEm.style.background = '#555'; }
    };
    bEm.style.cssText = 'padding:6px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;font-size:13px;margin-left:4px';
    bEm.title = 'AVARINIS REŽIMAS 24 val.: nestatoma nieko; lieka puolimų stebėjimas (išvedimas, gynėjų atsiėmimas), reidai ir oazės, kariai kiekviename kaime kas 10–30 min. iš visų resursų, likutis – į HAMMER (jei ten tos žaliavos sandėlis ne pilnas). Paspaudus dar kartą – išjungiama.';
    bEm.onclick = () => {
      if (emergOn()) { GM_setValue('emergUntil', 0); actLog('AVARINIS režimas IŠJUNGTAS ranka', 'w'); }
      else {
        GM_setValue('emergUntil', Date.now() + EMERG_HOURS * 3600000); GM_setValue('pending', 'null');
        actLog(`AVARINIS režimas ĮJUNGTAS ${EMERG_HOURS} val.: statybos stovi; kariai kas ${EMERG_TRAIN_EVERY[0]}–${EMERG_TRAIN_EVERY[1]} min. kiekviename kaime, likutis – į HAMMER, reidai ir puolimų stebėjimas veikia`, 'w');
      }
      paintEm();
    };
    paintEm(); setInterval(paintEm, 60000);
    const b6 = document.createElement('button');
    const paint6 = () => { const on = GM_getValue('trainOn', true), m = trainCfgFor(DID).mode; b6.textContent = on ? `Kariai: ĮJUNGTA (šis kaimas: ${m === 'auto' ? 'AUTO' : m === 'off' ? 'IŠJUNGTA' : 'PASIRINKTA'})` : 'Kariai: IŠJUNGTA'; b6.style.background = on ? '#686' : '#777'; };
    b6.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px';
    b6.onclick = () => showTrainPanel();
    paint6();
    const b7 = document.createElement('button');
    const paint7 = () => { const on = GM_getValue('cagesOn', false); b7.textContent = on ? `Narvai: ĮJUNGTA (${GM_getValue('cagesBag', 0)}+${GM_getValue('cagesEq', 0)})` : 'Narvai: IŠJUNGTA'; b7.style.background = on ? '#864' : '#777'; };
    b7.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px';
    b7.onclick = () => { GM_setValue('cagesOn', !GM_getValue('cagesOn', false)); GM_setValue('cagesDirty', 1); GM_setValue('oasisCache', '{}'); GM_setValue('oasisNext', 0); paint7(); };
    paint7();
    const b8 = document.createElement('button');
    b8.textContent = `Fermos (${Object.values(jget('farms', {})).filter(f => farmStatus(f).st !== 'aktyvus' && farmStatus(f).st !== 'naujas').length})` + (GM_getValue('raidNote', '') ? ' – ' + GM_getValue('raidNote', '') : '');
    b8.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px;background:#546';
    b8.onclick = showFarms;
    const b9 = document.createElement('button');
    b9.textContent = `Vietos (${(jget('sites', { list: [] }).list || []).length})`;
    b9.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px;background:#357';
    b9.onclick = showSites;
    const bExp = document.createElement('button');
    { const ec = expCfg(), es = expSt(); bExp.textContent = 'Auto kaimų įkūrimas: ' + (ec.on ? 'ĮJUNGTA (' + ({ wait: 'laukiam kult. taškų', prep: 'ruošiami įkūrėjai', send: 'siunčiama', enroute: 'pakeliui' }[es.phase] || es.phase) + ')' : 'IŠJUNGTA'); }
    bExp.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px;background:' + (expCfg().on ? '#2a6a3a' : '#666');
    bExp.onclick = showExpCfg;
    const bNo = document.createElement('button');                          // v22.77: „Nepulti“ sąrašas
    { const nt = (jget('noAttackTags', []) || []).length, np = (jget('noAttackPlayers', []) || []).length; bNo.textContent = `Nepulti / nežvalgyti: aljansai ${nt}, žaidėjai ${np}`; }
    bNo.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px;background:#7a3';
    bNo.title = 'Šių aljansų (ir jų „sparnų“, pvz. ABC-2) ir žaidėjų kaimai niekada nepuolami, nežvalgomi, neplėšiami; fermų sąraše jų taikiniai išjungiami; bangose – neleidžiami.\nSavo aljansas, jo sąjungos ir nepuolimo paktai saugomi automatiškai.';
    bNo.onclick = showNoAttack;
    const bK = document.createElement('button');
    const vName = d => (allVillages().indexOf(d) + 1) + ' kaimas „' + clean((document.querySelector(`#sidebarBoxVillageList .listEntry.village[data-did="${d}"] .name`) || {}).textContent || d).trim() + '“';   // eilė pagal įkūrimą
    const paintK = () => { const c = GM_getValue('heroResVil', 'auto'); bK.textContent = 'Kuprinės resursai → ' + (c === 'auto' || !allVillages().includes(c) ? `AUTO (naujausias: ${vName(heroResDid())})` : vName(c)); bK.style.background = '#6a6a46'; };
    bK.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px';
    bK.onclick = () => {                                                   // AUTO → 1 kaimas → 2 kaimas → … → AUTO
      const opts = ['auto', ...allVillages()], c = GM_getValue('heroResVil', 'auto');
      GM_setValue('heroResVil', opts[(Math.max(0, opts.indexOf(c)) + 1) % opts.length]);
      GM_setValue('heroResNext@' + heroResDid(), 0);                       // pasirinktas kaimas – patikrinti greitai
      paintK();
    };
    paintK();
    const bHm = document.createElement('button');
    const paintHm = () => {
      const vs = allVillages(), nm = r => { const l = vs.filter(x => roleOf(x) === r); return l.length ? l.map(v => clean((document.querySelector(`#sidebarBoxVillageList .listEntry.village[data-did="${v}"] .name`) || {}).textContent || v).trim()).join(', ') : '–'; };
      bHm.textContent = `Kaimų rolės: OFF ${nm('RESOURCE_START')} · HAMMER ${nm('HAMMER')} · kiti DEF`; bHm.style.background = '#6a4a6a';
    };
    bHm.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px';
    bHm.title = 'Atidaro „Statybų užsakymai“ – apačioje „Kaimų rolės“: kiekvienam kaimui galima parinkti OFF / HAMMER / DEF. Nieko nepasirinkus kaimas yra DEF.';
    paintHmRef = () => paintHm();
    bHm.onclick = () => { const o = document.getElementById('abOrd'); if (o) o.remove(); showOrders(); setTimeout(() => { const r = document.getElementById('abRoles'); r && r.scrollIntoView(); }, 50); };
    paintHm();
    const bN = document.createElement('button');
    bN.textContent = 'NPC mainai DABAR (mediena/molis 95 %)';
    bN.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px;background:#c70';
    bN.onclick = () => {
      if (!abConfirm('Pakeisti resursus per NPC (kainuos ~3 aukso)? Mediena ir molis ~95 %, likutis – geležis/grūdai.')) return;
      GM_setValue('npcManual', true); GM_setValue('pending', 'null');
      startChore('npc', '/build.php?gid=17&t=0');
    };
    const bE = document.createElement('button');
    bE.textContent = `Eiga: ${jget('progLog', []).length} įrašų (atsisiųsti)`;
    bE.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px;background:#555';
    bE.onclick = exportProgress;
    const bLog = document.createElement('button');
    bLog.textContent = 'Veiksmų žurnalas (24 val.)';
    bLog.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px;background:#555';
    bLog.onclick = showActLog;
    const bTm = document.createElement('button');
    bTm.textContent = 'Laiko apskaita (ką veikia %)';
    bTm.style.cssText = bLog.style.cssText;
    bTm.onclick = () => { const o = document.getElementById('abTm'); if (o) o.remove(); else showTimeAcct(24); };
    const bTr = document.createElement('button');
    bTr.textContent = 'Kariai per 24 val. (kiek pagaminta)';
    bTr.style.cssText = bLog.style.cssText;
    bTr.onclick = () => { const o = document.getElementById('abTr'); if (o) o.remove(); else showTrainStats(24); };
    const bRm = document.createElement('button');                          // v23.18
    bRm.textContent = '📱 Telefono pultas';
    bRm.style.cssText = bLog.style.cssText;
    bRm.onclick = showRemote;
    const bWv = document.createElement('button');
    bWv.textContent = (() => { const n = wavesGet().filter(p => p.st === 'planuota' || p.st === 'vykdoma').length; return 'Bangos (sinchroninis siuntimas)' + (n ? ` – suplanuota ${n}` : ''); })();
    bWv.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px;background:#a33';
    bWv.onclick = showWaves;
    const bOp = document.createElement('button');                          // v23.15
    bOp.textContent = 'Operacija (fake + tikros atakos)';
    bOp.style.cssText = bWv.style.cssText;
    bOp.onclick = showOp;
    const bMk = document.createElement('button');
    bMk.textContent = (() => { const c = jget('mktCfg', {}); const pv = c.prio && ownVillageList().find(v => v.did === c.prio); return 'Turgus' + (pv ? ` – viskas → „${pv.name}“` : ' (siuntimai tarp kaimų)'); })();
    bMk.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px;background:#357';
    bMk.onclick = showMarket;
    const bOr = document.createElement('button');
    bOr.textContent = (() => { const n = Object.values(jget('orders', {}) || {}).reduce((a, l) => a + l.length, 0); return `Statybų užsakymai${n ? ` (${n})` : ''}`; })();
    bOr.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px;background:#a63';
    bOr.onclick = showOrders;
    const bSt = document.createElement('button');
    bSt.textContent = statsBtnText();
    bSt.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px;background:#357';
    bSt.onclick = showStats;
    const bRs = document.createElement('button');
    bRs.textContent = 'Reidų suvestinė (taikiniai)';
    bRs.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px;background:#357';
    bRs.onclick = showRaidSum;
    const bVs = document.createElement('button');
    bVs.textContent = 'Kaimų būsena (statybos)';
    bVs.style.cssText = bRs.style.cssText.replace('#357', '#a53');
    bVs.onclick = showVillState;
    const bH = document.createElement('button');
    bH.textContent = (() => { const c = hc(); return `Karžygys: oazės nuo ${c.oasisMin} %, nuotykiai ${c.adv ? 'nuo ' + c.advMin + ' %' : 'IŠJ.'}`; })();
    bH.style.cssText = 'padding:4px 10px;color:#fff;border:0;border-radius:6px;font-weight:bold;cursor:pointer;display:block;margin-top:3px;font-size:11px;background:#7a4';
    bH.onclick = showHero;
    // v21.92: tvarkingas meniu – matoma tik STOP/START + „☰ Meniu“; mygtukai sugrupuoti į sulankstomus skyrius (nebeuždengia žaidimo)
    const LS = (k, d) => { try { const v = localStorage.getItem('ab_' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
    const LSset = (k, v) => { try { localStorage.setItem('ab_' + k, JSON.stringify(v)); } catch (e) {} };
    // v22.95: NAUJAS MENIU (1 variantas): skirtukai → plytelės (įj./išj.) → pasirinkimai (kelių būsenų) → langai. Mygtukų logika ta pati – naujas vaizdas
    // spaudžia senus mygtukus (jų onclick) ir būseną skaito iš jų teksto, todėl niekas nepasikeitė, kas ką daro.
    const T = (btn, label, icon) => ({ k: 'tile', btn, label, icon }), S = (btn, label, opts) => ({ k: 'seg', btn, label, opts }), L = (btn, label) => ({ k: 'link', btn, label });
    const tabs = [
      ['Statybos', [T(bB, 'Statybos', 'build'), L(bOr), L(bVs)]],
      ['Kariai', [T(bPN, 'Prieš naktį: visi resursai', 'moon'), T(bNA, 'Naktį kariai (HAMMER / OFF)', 'moon'), T(bD, 'Gynėjai reiduose', 'shield'), T(b7, 'Narvai', 'cage'),
        S(bSA, 'Kalvė', [['Išj', /auto IŠJUNGTA/i], ['Auto', /: AUTO/]]), L(b6, 'Kariai – nustatymai'), L(bWv), L(bOp)]],
      ['Reidai', [T(bRO, 'Visi oazių reidai', 'tree'), T(bEO, 'Tuščios oazės', 'tree'), T(bRV, 'Kitų kaimai (fermos)', 'home'), T(bGC, 'Aukso klubas', 'coin'),
        S(b4, 'Herojus → oazės su gyvūnais', [['Išj', /: IŠJUNGTA/], ['Bandymas', /BANDYMAS/], ['Įj', /: ĮJUNGTA/]]), S(bVF, 'Fermų sąrašas', [['Atranka', /atranka/i], ['Pilnas kas val.', /PILNAS/]]),
        L(b8), L(b9), L(bExp), L(bNo), L(bRs)]],
      ['Karžygys', [T(bHS, 'Šalmai treniruojant', 'shield'), S(bHP, 'Karžygio taškai', [['Atack', /ATACK/], ['Deff', /DEFF/]]), S(b2, 'Hero resursų gamyba', [['Rankinis', /RANKINIS/], ['Auto', /AUTO/]]), L(bH), L(bK)]],
      ['Ekonomika', [T(b3, 'Reklamos pagreitis', 'play'), S(bMM, 'Turgavietė', [['Išj', /: IŠJUNGTA/], ['Tik siuntimai', /TIK SIUNTIMAI/], ['Įj', /: ĮJUNGTA/]]), L(bMk), L(bHm), L(bN), L(b5)]],
      ['Žurnalai', [L(bSt), L(bE), L(bLog), L(bTm), L(bTr), L(bRm)]],
    ];
    const ICON = { build: '▣', moon: '☾', cart: '⇄', shield: '⛨', cage: '▦', tree: '♣', home: '⌂', coin: '¤', play: '▶' };
    const isOff = t => /IŠJUNG|NĖRA|DRAUDŽIAMA|RANKINIS/i.test(t), isWarn = t => /NEVEIKIA/i.test(t);
    const splitT = t => { t = clean(t).trim(); let i = t.indexOf(':'); if (i < 0) i = t.indexOf(' – '); if (i < 0) { const j = t.indexOf(' ('); return j > 0 ? [t.slice(0, j), t.slice(j + 2).replace(/\)$/, '')] : [t, '']; } return [t.slice(0, i).trim(), t.slice(i + 1).replace(/^\s*–\s*/, '').trim()]; };
    const panel = document.createElement('div');
    panel.style.cssText = 'display:none;width:390px;max-width:calc(100vw - 20px);max-height:calc(100vh - 110px);overflow-y:auto;background:#1f2126;border-radius:10px;margin-bottom:4px;color:#e8e8e8;font:13px sans-serif;box-shadow:0 2px 10px #0008';
    const tabBar = document.createElement('div'), body = document.createElement('div');
    tabBar.style.cssText = 'display:flex;flex-wrap:wrap;background:#17181c;border-bottom:1px solid #33353b;position:sticky;top:0;z-index:1';
    panel.append(tabBar, body);
    let curTab = LS('tab', 'Kariai'); if (!tabs.some(t => t[0] === curTab)) curTab = tabs[0][0];
    const el = (tag, css, txt) => { const e = document.createElement(tag); if (css) e.style.cssText = css; if (txt != null) e.textContent = txt; return e; };
    const head = txt => el('div', 'font-size:11px;color:#8e9097;padding:8px 10px 2px', txt);
    const renderTabs = () => {
      tabBar.innerHTML = '';
      for (const [nm, items] of tabs) {
        const t = el('span', 'padding:8px 6px;font-size:12px;cursor:pointer;user-select:none;' + (nm === curTab ? 'color:#fff;border-bottom:2px solid #6fbf73' : 'color:#9a9ca3;border-bottom:2px solid transparent'), nm);
        if (items.some(it => it.k === 'tile' && (isOff(it.btn.textContent) || isWarn(it.btn.textContent)))) { const d = el('span', 'display:inline-block;width:6px;height:6px;border-radius:50%;background:#e0a93b;margin-left:4px;vertical-align:2px'); d.title = 'kažkas šiame skirtuke išjungta'; t.appendChild(d); }
        t.onclick = () => { curTab = nm; LSset('tab', nm); renderMenu(); };
        tabBar.appendChild(t);
      }
    };
    const renderBody = () => {
      body.innerHTML = '';
      const items = (tabs.find(t => t[0] === curTab) || tabs[0])[1];
      const tiles = items.filter(i => i.k === 'tile'), segs = items.filter(i => i.k === 'seg'), links = items.filter(i => i.k === 'link');
      if (tiles.length) {
        const g = el('div', 'display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;padding:8px');
        for (const it of tiles) {
          const txt = clean(it.btn.textContent), off = isOff(txt), warn = !off && isWarn(txt);
          const c = el('div', 'border-radius:7px;padding:8px;font-size:12px;cursor:pointer;line-height:1.25;user-select:none;' + (off ? 'background:#2a2c32;color:#8e9097;border:1px solid #3a3c43' : warn ? 'background:#3d3220;color:#f0cf96;border:1px solid #6e5527' : 'background:#21402a;color:#bfe8c4;border:1px solid #2f6b3c'));
          c.append(el('span', 'margin-right:6px', ICON[it.icon] || '•'), document.createTextNode(it.label));
          c.title = txt; c.onclick = () => { it.btn.click(); renderMenu(); };
          g.appendChild(c);
        }
        body.appendChild(g);
      }
      if (segs.length) {
        body.appendChild(head('Nustatymai'));
        for (const it of segs) {
          const txt = clean(it.btn.textContent), act = it.opts.findIndex(o => o[1].test(txt));
          const r = el('div', 'display:flex;justify-content:space-between;align-items:center;gap:8px;padding:7px 10px;border-top:1px solid #2c2e34');
          const lab = el('span', '', it.label); lab.title = txt;
          const sg = el('span', 'display:inline-flex;border:1px solid #474a52;border-radius:6px;overflow:hidden;font-size:11px;flex:none');
          it.opts.forEach(([nm, re], i) => {
            const on = i === act, special = on && /Pilnas|Bandymas|Tik siuntimai/.test(nm);
            const o = el('span', 'padding:3px 7px;cursor:pointer;user-select:none;' + (on ? (special ? 'background:#a0712a;color:#fff' : (i === 0 && it.opts.length > 1 && /Išj|Rankinis|Atranka/.test(nm)) ? 'background:#55585f;color:#fff' : 'background:#3f8f4c;color:#fff') : 'color:#9a9ca3'), nm);
            o.onclick = () => { for (let k = 0; k < it.opts.length + 1 && !re.test(clean(it.btn.textContent)); k++) it.btn.click(); renderMenu(); };
            sg.appendChild(o);
          });
          r.append(lab, sg); body.appendChild(r);
        }
      }
      if (links.length) {
        body.appendChild(head('Langai ir veiksmai'));
        for (const it of links) {
          const [m, sub] = splitT(it.btn.textContent);
          const r = el('div', 'display:flex;justify-content:space-between;align-items:center;gap:8px;padding:7px 10px;border-top:1px solid #2c2e34;cursor:pointer');
          const l = el('span', ''); l.append(el('span', '', it.label || m)); if (sub || (it.label && m !== it.label)) l.append(el('span', 'display:block;font-size:11px;color:#8e9097', it.label ? clean(it.btn.textContent) : sub));
          r.append(l, el('span', 'color:#8e9097', '›')); r.title = clean(it.btn.textContent);
          r.onclick = () => { it.btn.click(); setTimeout(renderMenu, 300); };
          body.appendChild(r);
        }
      }
      body.appendChild(el('div', 'height:6px'));
    };
    const renderMenu = () => { renderTabs(); renderBody(); };
    renderMenu();
    REMOTE_UI = {                                                       // v23.18: tas pats meniu – telefono pultui (būsena ir paspaudimai per tuos pačius mygtukus)
      b,
      snap: () => tabs.map(([nm, items]) => ({ n: nm, it: items.map((i, ix) => { const x = clean(i.btn.textContent); if (i.k === 'link') { const [m, sub] = splitT(x); return { k: 'l', i: ix, l: i.label || m, x: i.label ? x : sub }; } return i.k === 'tile' ? { k: 't', l: i.label, on: !isOff(x), w: isWarn(x), x } : { k: 's', l: i.label, o: i.opts.map(o => o[0]), a: i.opts.findIndex(o => o[1].test(x)), x }; }) })).filter(t => t.it.length),
      link: (tab, ix) => { const t = tabs.find(q => q[0] === tab), it = t && t[1][ix]; return it && it.k === 'link' ? it : null; },
      paint: () => { try { renderMenu(); } catch (e) {} },
      press: c => {
        const tab = tabs.find(t => t[0] === c.tab), it = tab && tab[1].find(i => i.label === c.l && i.k === (c.c === 'tile' ? 'tile' : 'seg'));
        if (!it) return '';
        if (it.k === 'tile') { const was = !isOff(clean(it.btn.textContent)); if (c.v !== undefined && !!c.v === was) return ''; it.btn.click(); renderMenu(); return `${c.tab} › ${c.l}: ${was ? 'išjungta' : 'įjungta'}`; }
        const o = it.opts[c.o]; if (!o) return '';
        for (let k = 0; k < it.opts.length + 1 && !o[1].test(clean(it.btn.textContent)); k++) it.btn.click();
        renderMenu(); return `${c.tab} › ${c.l}: ${o[0]}`;
      }
    };
    setInterval(() => { if (panel.style.display !== 'none') renderMenu(); }, 5000);
    const bMenu = document.createElement('button');
    const paintMenu = () => { const o = LS('open', false); bMenu.textContent = o ? '✕ Meniu' : '☰ Meniu'; panel.style.display = o ? 'block' : 'none'; };
    bMenu.style.cssText = 'padding:6px 12px;color:#fff;background:#445;border:0;border-radius:6px;font-weight:bold;cursor:pointer;font-size:13px;margin-left:4px';
    bMenu.onclick = () => { LSset('open', !LS('open', false)); paintMenu(); };
    paintMenu();
    const row = document.createElement('div'); row.append(b, bEm, bMenu);
    wrap.append(panel, row, statusEl);
    document.body.appendChild(wrap);
  }

  // Nakties „atsikėlimai“ kaitaliojasi nevienodomis serijomis: 1–2 naktis atsikeliama, 1–2 naktis – ne (pvz. taip, taip, ne, taip, ne, ne, taip …)
  function nightWakeToday(today) {
    const d = jget('wakeDay', null);
    if (d && d.day === today) return d.wake;                              // tos dienos sprendimas jau priimtas
    let p = jget('wakePlan', null);
    if (!p || !(p.left > 0)) p = { wake: p ? !p.wake : Math.random() < 0.6, left: rand(1, 2) };
    p.left--; jset('wakePlan', p); jset('wakeDay', { day: today, wake: p.wake });
    log(p.wake ? 'Šią naktį bus trumpas atsikėlimas' : 'Šią naktį be atsikėlimo (miegama)');
    return p.wake;
  }
  function pauseWindow() {
    const today = tzParts().day;
    let w = jget('pauseW', null);
    const short = (GM_getValue('shortNightUntil', 0) || 0) > Date.now();
    if (!w || w.day !== today || !!w.short !== short || w.v !== 3 || !!w.na !== nightArmyOn()) {      // v:3 – pauzė pagal Lietuvos laiką; senas šios dienos langas perskaičiuojamas
      if (short) { const f = 2 + Math.random() * 2; w = { day: today, from: f, to: f + SHORT_NIGHT_H, short: true, v: 3 }; }   // START: pauzė ~2 val. tarp 2 ir 6 ryto
      else { const wk = [5, 6].includes(tzParts().dow) ? WEEKEND_SHIFT[0] + Math.random() * (WEEKEND_SHIFT[1] - WEEKEND_SHIFT[0]) : 0; const f = NIGHT_FROM[0] + Math.random() * (NIGHT_FROM[1] - NIGHT_FROM[0]) + wk; w = { day: today, from: f, to: f + NIGHT_LEN[0] + Math.random() * (NIGHT_LEN[1] - NIGHT_LEN[0]), v: 3 }; }   // penktadienį–šeštadienį kiek vėliau; visada ≥ 6 val.
      // „atsikėlimas“ nakčia: vienas trumpas langas pauzės viduryje (tik ilgoje pauzėje) – statybos, reidai, herojus
      if (NIGHT_WAKE && w.to - w.from >= 4 && nightWakeToday(today)) {
        const at = w.from + (w.to - w.from) * (0.35 + Math.random() * 0.3);
        w.wakeFrom = at; w.wakeTo = at + rand(...NIGHT_WAKE_MIN) / 60;
      }
      w.na = nightArmyOn();
      if (!w.wakeFrom && w.na && !short && nightWakeToday(today)) {        // v22.11: nakties kariai – atsikėlimas NE kietoje naktyje: prieš ją arba po jos
        const before = [w.from + 0.25, HARD_NIGHT[0] - 0.62], after = [HARD_NIGHT[1] + 0.1, w.to - 0.62];   // langas ≤ 35 min. – baigiasi iki kietos nakties / iki pauzės pabaigos
        const opts = [before, after].filter(([a, b]) => b - a >= 0.25);
        if (opts.length) { const [a, b] = opts[Math.floor(Math.random() * opts.length)]; const at = a + Math.random() * (b - a); w.wakeFrom = at; w.wakeTo = at + rand(...NIGHT_WAKE_MIN) / 60; w.wakeArmy = true; }
      }
      jset('pauseW', w);
    }
    return w;
  }
  // NAKTIES PAUZĖ skaičiuojama pagal LIETUVOS laiką (PAUSE_TZ), o ne pagal tai, kokia laiko juosta nustatyta įrenginyje ar žaidime
  // (pvz. kompiuteris ant Amerikos laiko – pauzė vis tiek 00:30–08:30 pagal Vilnių). Reikia tik, kad įrenginio laikrodis rodytų tikrą momentą.
  const PAUSE_TZ = 'Europe/Vilnius';
  function tzParts() {
    try {
      const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: PAUSE_TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' }).formatToParts(new Date()).map(x => [x.type, x.value]));
      return { h: (+p.hour % 24) + (+p.minute) / 60, day: `${p.year}-${p.month}-${p.day}`, dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
    } catch (e) { const d = new Date(); return { h: d.getHours() + d.getMinutes() / 60, day: d.toDateString(), dow: d.getDay() }; }
  }
  function nowHour() { return tzParts().h; }
  // Kiek valandų iki nakties pauzės pradžios (0 – jau pauzė); kitos dienos pradžia nežinoma – ~2:15
  function hoursToPauseStart() {
    const w = pauseWindow(), h = nowHour();
    if (h < w.from) return w.from - h;
    if (h < w.to) return 0;
    return 24 - h + 1.0;
  }
  function inPause() {
    if (!NIGHT_PAUSE) return false;
    if (Date.now() < (GM_getValue('defUntil', 0) || 0) || nightDefWindow().inside) return false;     // pastebėtas puolimas: trumpam „atsibundam“ perskaityti laiką, o prieš pat atvykimą – ginti
    const hNow = nowHour(), hard = hNow >= HARD_NIGHT[0] && hNow < HARD_NIGHT[1];
    if (!hard && (Date.now() < (GM_getValue('awakeUntil', 0) || 0) || Date.now() < (GM_getValue('rushUntil', 0) || 0))) return false;   // mygtukai (įjungimas / START) kietos nakties NEpanaikina
    if (!hard && preNightNow()) return false;                             // v22.78: prieš naktį – ratas dar nebaigtas
    const w = pauseWindow(), h = nowHour();
    if (!hard && w.wakeFrom && h >= w.wakeFrom && h < w.wakeTo) {        // nakties „atsikėlimas“ (kietoje naktyje – niekada)
      if (GM_getValue('wakeDone_' + w.day, false)) return true;          // serija baigta – miegam toliau
      if (!GM_getValue('wakeLogged_' + w.day, false)) {
        GM_setValue('wakeLogged_' + w.day, true); GM_setValue('wakeActive', w.day);
        GM_setValue('sessEnd', 0); GM_setValue('breakEnd', 0);
        // visi darbai „subręsta“ iškart: reidai, herojus, užduotys, kariai
        for (const k of ['oasisNext', 'advNext', 'advBadgeNext', 'questBadgeNext', 'starNext']) GM_setValue(k, 0);
        for (const k of ['flNext', 'raidNext', 'trainNext', 'taskNext', 'heroResNext', 'eoNext']) vset(k, 0);
        log('Nakties atsikėlimas: visa serija iš eilės, tada vėl miegas');
      }
      return false;
    }
    return (h >= w.from && h < w.to) || hard;
  }
  const wakeActive = () => { const w = jget('pauseW', null); return !!(w && GM_getValue('wakeActive', '') === w.day && !GM_getValue('wakeDone_' + w.day, false)); };
  const nightArmyNow = () => { if (!nightArmyOn() || !wakeActive()) return false; const w = jget('pauseW', null); return !!(w && w.wakeArmy); };
  function wakeFinish() {                                               // nebėra ką daryti – serija baigta
    const w = jget('pauseW', null); if (!w) return false;
    GM_setValue('wakeDone_' + w.day, true); GM_setValue('wakeActive', '');
    log('Nakties serija baigta – miegu iki ryto'); setStatus('nakties serija baigta – miegu');
    later(pauseWakeSec(), () => (navTo('/dorf1.php')));
    return true;
  }
  function pauseWakeSec() {
    const w = pauseWindow(), h = nowHour();
    const next = (w.wakeFrom && h < w.wakeFrom) ? w.wakeFrom : w.to;       // pirma – atsikėlimas, paskui – rytas
    return Math.max(60, (next - h) * 3600) + rand(30, next === w.to ? 900 : 180);
  }

  // Ar dabar vyksta pertrauka (START režimu pertraukų nėra)
  const onBreakNow = () => Date.now() < (GM_getValue('breakEnd', 0) || 0) && Date.now() >= (GM_getValue('rushUntil', 0) || 0);
  // Darbo sesijos ir pertraukos. Grąžina true, jei dabar pertrauka (tada nieko nedarome iki jos pabaigos).
  function breakCheck() {
    const now = Date.now();
    if (now < (GM_getValue('rushUntil', 0) || 0)) return false;          // START režimas – be pertraukų
    let sessEnd = GM_getValue('sessEnd', 0) || 0, breakEnd = GM_getValue('breakEnd', 0) || 0;
    const last = GM_getValue('lastSeen', 0) || 0;
    GM_setValue('lastSeen', now);
    if (!sessEnd) { sessEnd = now + rand(...WORK) * 60000; GM_setValue('sessEnd', sessEnd); log(`Nauja darbo sesija iki ${hhmm(sessEnd)}`); }
    // Jei skriptas ilgai nedirbo (atsijungęs, uždarytas langas, ilgas laukimas) – tas laikas jau buvo „pertrauka“, pradedam naują sesiją
    if (now >= breakEnd && now >= sessEnd && last && now - last > BREAK[1] * 60000) {
      sessEnd = now + rand(...WORK) * 60000;
      GM_setValue('sessEnd', sessEnd);
      log(`Buvau dingęs ${Math.round((now - last) / 60000)} min. (tai ir buvo pertrauka) – nauja sesija iki ${hhmm(sessEnd)}`);
    }
    // v22.61: PRIEŠ PERTRAUKĄ – greitas visų kaimų ratas: kiekviename užpildoma statybų eilė (su Plus – visos vietos), kad per pertrauką statybos nestovėtų.
    // Gyvai 03.12: po 50–95 min. pertraukų statybos visuose kaimuose buvo baigusios prieš 20–66 min. Ratas trunka ≤ PREBREAK_MIN; baigus – pertrauka iškart.
    const pbTs = GM_getValue('preBreakTs', 0) || 0, pbActive = now - pbTs < PREBREAK_MIN * 60000;
    if (now >= breakEnd && now >= sessEnd && !pbActive && now - pbTs > 30 * 60000 && allVillages().length > 1) {
      GM_setValue('preBreakTs', now); GM_setValue('sessEnd', now + PREBREAK_MIN * 60000);
      { const oth = allVillages().filter(v => v !== DID), rp = roundPick(oth), hB = LONG_BREAK[1] / 60 + 0.5;
        const risk = oth.filter(v => !rp.includes(v) && ovfSoonOf(v, hB) >= OVF_SEND);   // v22.87: ir pastatyti kaimai, kurių sandėlis per pertrauką prisipildytų
        jset('roundLeft', shuffle(rp.concat(risk)));
        if (risk.length) log(`Prieš pertrauką: ${risk.length} kaim. sandėlis per pertrauką prisipildytų – aplankysiu ir juos`); }
      log(`Prieš pertrauką: apeinu visus kaimus ir užpildau statybų eiles (iki ${PREBREAK_MIN} min.)`);
      return false;
    }
    if (pbActive && now < sessEnd && now - pbTs > 90000 && !(jget('roundLeft', []) || []).length) sessEnd = now;   // ratas baigtas anksčiau – pertrauka dabar
    // v23.03: PERTRAUKA TIK APĖJUS RATĄ – kol prieš pertrauką pradėtas ratas nebaigtas (liko kaimų), pertraukos nepradedam (iki 2 × PREBREAK_MIN)
    if (now >= breakEnd && now >= sessEnd && (jget('roundLeft', []) || []).length && now - pbTs < 2 * PREBREAK_MIN * 60000) return false;
    if (now >= breakEnd && now >= sessEnd) {
      const len = Math.random() < LONG_BREAK_CHANCE ? rand(...LONG_BREAK) : rand(...BREAK);
      breakEnd = now + len * 60000;
      GM_setValue('breakEnd', breakEnd);
      GM_setValue('sessEnd', breakEnd + rand(...WORK) * 60000);
      log(`PERTRAUKA ${len} min. (iki ${hhmm(breakEnd)})${len >= LONG_BREAK[0] ? ' – ilga' : ''}; kitą sesiją baigsiu apie ${hhmm(GM_getValue('sessEnd', 0))}`);
    }
    if (now < breakEnd) {
      setStatus(`pertrauka iki ${hhmm(breakEnd)}`);
      const left = Math.max(30, (breakEnd - now) / 1000), peek = BREAK_GUARD && DODGE ? rand(...BREAK_GUARD) * 60 : Infinity;
      later(Math.min(left, peek) + humanDelay(), () => (navTo('/dorf1.php')));          // žvilgsnis: onDorf1 pirma patikrina puolimus (attackGoto), paskui vėl pertrauka
      return true;
    }
    return false;
  }

  // Jei kurį laiką nesilankėme, pradedame apvažiavimą: aplankome visus kitus kaimus atsitiktine tvarka
  function planRound() {
    const now = Date.now(), last = GM_getValue('lastSeen', 0) || 0;
    GM_setValue('lastSeen', now);
    const others = roundPick(allVillages().filter(v => v !== DID));
    if (others.length && now - last > ROUND_IDLE * 60000) jset('roundLeft', shuffle(others));
  }

  // Kito kaimo / perkrovimo planavimas: kiekvienam kaimui saugomas "kada vėl tikrinti"
  // Kaimas aplankomas ne rečiau kaip kas VISIT_MAX_MIN, net jei statybų eilė užimta ilgai – kitaip stoja plėšimai, oazės, rėmimas
  const VISIT_MAX_MIN = { RESOURCE_START: 10, HAMMER: 10 };            // kariniai kaimai (EI) – kas 10 min.; kiti – kas 30 min.
  // SPRINTAS: kai statyba trumpa (laukas kyla ≤ 5 min. – naujas kaimas, žemi lygiai), jos pabaigos laukiama TAME PAČIAME kaime ir statoma iš karto.
  // Anksčiau po kiekvieno trumpo kėlimo skriptas išvažiuodavo į kitus kaimus (chorai, reidai…) ir grįždavo po kelių–keliolikos min. – 1 min. statyba
  // virsdavo 10+ min. ciklu. Sprintas ribotas: ≤ SPRINT_MAX_MIN iš eilės, paskui SPRINT_REST_MIN pertrauka kitiems kaimams;
  // neįjungiamas, jei kuris nors kitas kaimas vėluoja > SPRINT_OVERDUE_MIN.
  const SPRINT_TIMER_MAX = 300, SPRINT_MAX_MIN = 15, SPRINT_REST_MIN = 5, SPRINT_OVERDUE_MIN = 12;
  const sprintTimerMax = () => (newvActive(DID) ? NEWV_SPRINT.timer : SPRINT_TIMER_MAX);
  function sprintOk() {
    const now = Date.now();
    if (now < (vget('sprintRest', 0) || 0)) return false;
    const nvb = newvActive(DID), sMax = nvb ? NEWV_SPRINT.max : SPRINT_MAX_MIN, sRest = nvb ? NEWV_SPRINT.rest : SPRINT_REST_MIN, sOver = nvb ? NEWV_SPRINT.overdue : SPRINT_OVERDUE_MIN;
    const due = jget('due', {}), vs = allVillages();
    if (vs.some(v => v !== DID && due[v] && due[v] < now - sOver * 60000)) return false;     // kitas kaimas per ilgai laukia
    let t0 = vget('sprintT0', 0) || 0;
    if (!t0 || now - (vget('sprintLast', 0) || 0) > 4 * 60000) { t0 = now; vset('sprintT0', t0); log('Sprintas: trumpos statybos – lieku šiame kaime ir statau iš eilės'); }
    vset('sprintLast', now);
    if (now - t0 > sMax * 60000) { vset('sprintRest', now + sRest * 60000); vset('sprintT0', 0); log('Sprintas baigtas – ' + sRest + ' min. kitiems kaimams'); return false; }
    return true;
  }
  // v21.99: STATYBŲ BUDĖJIMAS – kiekvienam kaimui atsimenam, kada baigsis pirmoji jo statyba (bDue). Kai ji baigiasi, tas kaimas aplankomas PIRMAS
  // (prieš apvažiavimo ratą ir prieš šalutinius darbus), kad statybų linija nestovėtų tuščia iki kito rato. Vėlavimas (pabaiga → atvykimas) kaupiamas statistikai.
  const BDUE_GRACE_S = 45, BDUE_MAX_AGE_H = 6;
  function bDueMark() {                                                   // dorf1: PRIEŠ atnaujinant vLast
    const now = Date.now(), bd = jget('bDue', {}) || {}, vl = jget('vLast', {}) || {};
    const prev = +bd[DID] || 0, seen = +vl[DID] || 0;
    if (prev && prev <= now && seen < prev && now - prev < BDUE_MAX_AGE_H * 3600000) {   // statyba baigėsi, kol čia nebuvome – kiek pavėlavome
      const late = Math.round((now - prev) / 1000);
      const L = jget('bLate', []) || []; L.push([now, DID, late]); jset('bLate', L.slice(-400));
      if (late > 10 * 60) actLog(`statyba baigėsi prieš ${Math.round(late / 60)} min. – atvykau pavėlavęs`, 'w');
    }
    const m = minTimer();
    bd[DID] = isFinite(m) ? now + m * 1000 : 0; jset('bDue', bd);
  }
  // ---- v22.86: TRAVIAN PLUS – „Gyvenvietės apžvalga“ (/village/statistics…). Su Plus vienu kartu matomi VISI kaimai: resursai, sandėlio / klėties talpa,
  // gamyba, kada ištuštės / prisipildys klėtis (→ grūdų balansas su kariais), kiek statybų vyksta, Kareivinių / Arklidės / Dirbtuvių eilių likęs laikas.
  // Kas PLUS_SCAN_MIN min. (tik su Plus, ne pauzės / pertraukos metu) perskaitoma 6 puslapiai (fetch – aktyvus kaimas nekeičiamas). Naudojama:
  //  • villStock visiems kaimams (siuntimai, grūdų tiekimas, visų kaimų grūdų balansas) – nebereikia lankyti kaimo vien tam, kad sužinotum atsargas;
  //  • qEnd (Kareivinės 19 / Arklidė 20 / Dirbtuvės 21) – tikros eilės visuose kaimuose (HAMMER / OFF „pilnas?“ sprendimai, gavėjų parinkimas);
  //  • kaimas, kuriame statybų eilė TUŠČIA (o planas nebaigtas), pažymimas „statyba baigėsi“ → aplankomas pirmas (bOverdue). Ne dažniau kaip kas PLUS_IDLE_MIN.
  // Lentelių struktūra patikrinta gyvai 2026-12-08 (table#overview / #ressources / #capacity / #production / #warehouse / table.under_progress; td.vil a[href*=newdid]).
  const PLUS_STATS = true, PLUS_SCAN_MIN = [8, 14], PLUS_IDLE_MIN = 15;
  const plusNum = t => { const m = clean(String(t || '')).replace(/[\u202a-\u202e\u200e\u200f]/g, '').replace(/[^\d−-]/g, ''); return m ? parseInt(m.replace('−', '-'), 10) : NaN; };
  const plusDid = tr => { const a = tr.querySelector('td.vil a[href*="newdid"], td.villageName a[href*="newdid"], a[href*="newdid"]'); const m = a && (a.getAttribute('href') || '').match(/newdid=(\d+)/); return m ? m[1] : null; };
  const plusSec = t => { const m = clean(String(t || '')).match(/(\d+):(\d{2}):(\d{2})/); return m ? (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) : null; };
  function plusParse(docs, now = Date.now()) {                            // grąžina {did: {have, cw, cg, prod3, cropNet, bau, q:{19,20,21}}}
    const out = {}, V = d => (out[d] = out[d] || {});
    const rows = (d, sel) => d ? [...d.querySelectorAll(sel + ' tbody tr')].filter(r => !r.classList.contains('sum') && !r.classList.contains('empty')) : [];
    for (const r of rows(docs.res, 'table#ressources')) { const d = plusDid(r); if (!d) continue; const h = ['lum', 'clay', 'iron', 'crop'].map(c => plusNum((r.querySelector('td.' + c) || {}).textContent)); if (h.every(x => !isNaN(x))) V(d).have = h; }
    for (const r of rows(docs.cap, 'table#capacity')) { const d = plusDid(r); if (!d) continue; const w = plusNum((r.querySelector('td.max123') || {}).textContent), g = plusNum((r.querySelector('td.max4') || {}).textContent); if (w > 0 && g > 0) { V(d).cw = w; V(d).cg = g; } }
    for (const r of rows(docs.prod, 'table#production')) { const d = plusDid(r); if (!d) continue; const p = ['lum', 'clay', 'iron', 'crop'].map(c => plusNum((r.querySelector('td.' + c) || {}).textContent)); if (p.slice(0, 3).every(x => !isNaN(x))) V(d).prod = p; }
    for (const r of rows(docs.wh, 'table#warehouse')) { const d = plusDid(r); if (!d) continue; const td = r.querySelector('td.max4'); if (!td) continue;
      const tm = td.querySelector('.timer'), sec = tm ? (parseInt(tm.getAttribute('value'), 10) || plusSec(tm.textContent)) : plusSec(td.textContent);
      const neg = !!td.querySelector('.crit') || /[−-]/.test(clean(td.textContent).replace(/\d+:\d+:\d+/, ''));
      if (sec > 0) V(d).cropT = { sec, neg }; }
    for (const r of rows(docs.ov, 'table#overview')) { const d = plusDid(r); if (!d) continue; V(d).bau = r.querySelectorAll('td.bui img.bau, td.bui img').length; }
    if (docs.tr) for (const r of docs.tr.querySelectorAll('table.under_progress tbody tr, #content table tbody tr')) {
      const d = plusDid(r); if (!d) continue; const q = {};
      for (const c of r.cells) { const a = c.querySelector('a[href*="id="]'); const m = a && (a.getAttribute('href') || '').match(/[?&](?:gid|id)=(\d+)/g); if (!m) continue;
        const gid = +(m.map(x => x.replace(/\D/g, '')).find(x => ['19', '20', '21', '29', '30', '46'].includes(x)) || 0); if (!gid) continue;
        const sec = plusSec(c.textContent); q[gid] = sec === null ? 0 : sec; }
      if (Object.keys(q).length) V(d).q = q;
    }
    for (const [d, o] of Object.entries(out)) {                         // grūdų balansas (su karių išlaikymu) iš klėties laikmačio
      if (o.cropT && o.have && o.cg) o.cropNet = Math.round(o.cropT.neg ? -o.have[3] * 3600 / o.cropT.sec : Math.max(0, o.cg - o.have[3]) * 3600 / o.cropT.sec);
    }
    return out;
  }
  let plusScanBusy = false;
  const plusStatsDue = () => PLUS_STATS && !plusScanBusy && plusOn() && Date.now() >= (GM_getValue('plusScanNext', 0) || 0);
  async function plusStatsScan(force) {
    if (!PLUS_STATS || plusScanBusy || !plusOn()) return false;
    const now = Date.now(); if (!force && now < (GM_getValue('plusScanNext', 0) || 0)) return false;
    GM_setValue('plusScanNext', now + rand(...PLUS_SCAN_MIN) * 60000);
    plusScanBusy = true;
    try {
      const get = async u => { await sleep(rand(...BG_PAGE_GAP), true); const r = await fetch(u, { credentials: 'include' }); if (!r.ok) return null; return new DOMParser().parseFromString(await r.text(), 'text/html'); };
      const docs = { ov: await get('/village/statistics/overview'), res: await get('/village/statistics/resources/resources'), cap: await get('/village/statistics/resources/capacity'),
                     prod: await get('/village/statistics/resources/production'), wh: await get('/village/statistics/resources/warehouse'), tr: await get('/village/statistics/troops/training') };
      const P = plusParse(docs, Date.now()), t = Date.now(), mine = new Set(allVillages().map(String));
      const vs = jget('villStock', {}) || {}, bd = jget('bDue', {}) || {}, vl = jget('vLast', {}) || {}, idl = jget('plusIdle', {}) || {}, bqs = {};
      let nV = 0, nQ = 0, idle = [];
      for (const [d, o] of Object.entries(P)) {
        if (!mine.has(d)) continue;
        if (d !== String(DID) && o.have && o.cw) {                         // aktyvaus kaimo dorf1 duomenys tikslesni
          const prev = vs[d] || {}, prod = o.prod ? o.prod.slice(0, 3).concat([o.cropNet != null ? o.cropNet : (prev.prod ? prev.prod[3] : o.prod[3])]) : (prev.prod || null);
          vs[d] = { have: o.have, cw: o.cw, cg: o.cg, ts: t, prod, src: 'plus' }; nV++;
        }
        if (o.q) { const qe = GM_getValue('qEnd@' + d, {}) || {}; for (const [g, sec] of Object.entries(o.q)) qe[g] = t + sec * 1000; GM_setValue('qEnd@' + d, qe); nQ++; }
        if (o.bau != null) {
          bqs[d] = { n: o.bau, ts: t };
          const planDone = Date.now() - (GM_getValue('planDoneTs@' + d, 0) || 0) < 4 * 3600000;
          if (d !== String(DID) && o.bau === 0 && !planDone && t - (+vl[d] || 0) > PLUS_IDLE_MIN * 60000 && t - (+idl[d] || 0) > PLUS_IDLE_MIN * 60000 && !((+bd[d] || 0) && +bd[d] < t)) {
            bd[d] = t - (BDUE_GRACE_S + 5) * 1000; idl[d] = t; idle.push(d);
          }
        }
      }
      { const cur = jget('villStock', {}) || {}; for (const d of Object.keys(vs)) if (d !== String(DID)) cur[d] = vs[d]; jset('villStock', cur); }
      jset('bDue', bd); jset('plusIdle', idl); jset('plusBq', bqs);
      const nm = d => (ownVillageList().find(v => v.did === d) || {}).name || d;
      log(`PLUS apžvalga: atsargos ${nV} kaim., eilės ${nQ} kaim.` + (idle.length ? ` | tuščia statybų eilė: ${idle.map(nm).join(', ')} → aplankysiu pirmus` : ''));
      return true;
    } catch (e) { log('PLUS apžvalgos klaida:', e && e.message); return false; }
    finally { plusScanBusy = false; }
  }
  function bOverdue() {                                                   // kitas kaimas, kurio statyba jau baigėsi, o mes ten dar nebuvome (labiausiai vėluojantis)
    const now = Date.now(), bd = jget('bDue', {}) || {}, vl = jget('vLast', {}) || {}, vs = allVillages();
    let best = null, bt = Infinity;
    for (const v of vs) {
      if (v === DID) continue;
      const t = +bd[v] || 0;
      if (!t || t > now - BDUE_GRACE_S * 1000 || now - t > BDUE_MAX_AGE_H * 3600000 || (+vl[v] || 0) >= t) continue;
      if (t < bt) { bt = t; best = v; }
    }
    return best;
  }
  function scheduleNext(waitSec, sprint) {
    const due = jget('due', {});
    waitSec = Math.min(waitSec, visitMax(DID) * 60 * (Math.random() < 0.1 ? 1.8 + Math.random() * 1.2 : 0.7 + Math.random() * 0.9));   // ritmas nepastovus: kartais ilgai nežiūrima
    due[DID] = Date.now() + waitSec * 1000;
    jset('due', due);
    if (newvActive(DID)) {                                                   // naujas kaimas laukia resursų – einam pas turtingiausią rėmėją (jis iškart siunčia)
      let dn = null; try { dn = newvPullTarget(); } catch (e) {}
      if (dn) { setStatus('naujo kaimo spurtas: einu pas rėmėją #' + dn); later(rand(...VILLAGE_GAP), () => (navTo(`/dorf1.php?newdid=${dn}`))); return; }
    }
    if (sprint && sprintOk()) { later(Math.max(waitSec, 4), () => (navTo('/dorf1.php'))); return; }
    // v22.66: pastatytas kaimas (lankomas retai) – kol jame pradedami darbai (kariai, siuntimas, prekyba…), liekam (iki BV_STAY_MAX min. nuo atvykimo)
    if (builtVil(DID) || Date.now() < (vget('choreSess', 0) || 0)) {   // ir darbų sesija bet kuriame kaime (HAMMER: kariai, sąrašai, nuotykiai…)
      const arr = jget('bvArr', {}) || {}, now = Date.now();
      if (arr.did !== DID || now - (arr.last || 0) > 15 * 60000) { arr.did = DID; arr.ts = now; }
      arr.last = now; jset('bvArr', arr);
      if (now - (vget('bvStayTs', 0) || 0) < 3 * 60000 && now - arr.ts < BV_STAY_MAX * 60000 && attackInMin() >= 30) { later(rand(4, 12), () => navTo('/dorf1.php')); return; }
    }
    // v21.99: kaimas, kurio statyba jau baigėsi – pirmas (prieš ratą)
    { const od = bOverdue();
      if (od) {
        jset('roundLeft', (jget('roundLeft', []) || []).filter(v => v !== od));
        setStatus('einu į kaimą, kuriame baigėsi statyba');
        later(rand(...VILLAGE_GAP), () => (navTo(`/dorf1.php?newdid=${od}`)));
        return;
      } }
    // Apvažiavimas: kol neapėjome visų kaimų, einame tiesiai į kitą (greitai, kaip žmogus spaudinėdamas kaimų sąrašą)
    const vs = allVillages();
    const left = jget('roundLeft', []).filter(v => v !== DID && vs.includes(v));
    if (left.length) {
      const next = left.shift();
      jset('roundLeft', left);
      later(rand(...VILLAGE_GAP) + (Math.random() < 0.25 ? humanDelay() : 0), () => (navTo(`/dorf1.php?newdid=${next}`)));
      return;
    }
    jset('roundLeft', []);
    let best = DID, bestT = due[DID];
    for (const v of vs) { const t = due[v] || 0; if (t < bestT) { best = v; bestT = t; } }
    const diff = Math.max(0, (bestT - Date.now()) / 1000);
    if (best === DID) {
      later(Math.max(diff, 4) + (Math.random() < 0.06 ? rand(20, 90) : 0), () => (navTo('/dorf1.php')));   // retai užsibūnama ilgiau (anksčiau 12 %, iki 200 s)
    } else {
      later(Math.max(diff, rand(...VILLAGE_GAP) + (Math.random() < 0.3 ? humanDelay() : 0)), () => (navTo(`/dorf1.php?newdid=${best}`)));
    }
  }

  // ---------- Duomenų skaitymas ----------
  function readFields(doc) {
    return [...doc.querySelectorAll('#resourceFieldContainer a.resourceField')].map(a => ({
      slot: (u => u.searchParams.get('inslot') || (a.className.match(/buildingSlot(\d+)/) || [])[1] || u.searchParams.get('id'))(new URL(a.getAttribute('href'), location.origin)),   // v23.36: naujas adresas /building?id=<gid>&inslot=<vieta>
      lvl: parseInt((a.className.match(/level(\d+)/) || [])[1], 10) || 0,
      gid: parseInt((a.className.match(/gid(\d)/) || [])[1], 10) || 1,
      uc: a.classList.contains('underConstruction'),
      good: a.classList.contains('good'),
    }));
  }

  function readBuildings(doc) {
    const out = [];
    doc.querySelectorAll('.buildingSlot[data-aid]').forEach(s => {
      const aid = parseInt(s.getAttribute('data-aid'), 10);
      if (!aid || aid < 19) return;
      const gid = parseInt(s.getAttribute('data-gid'), 10) || 0;
      const lab = s.querySelector('.labelLayer');
      const lvl = lab ? parseInt(lab.textContent, 10) || 0
                      : parseInt((s.innerHTML.match(/level(\d+)/) || [])[1], 10) || 0;
      const uc = !!s.querySelector('.underConstruction') || s.classList.contains('underConstruction');
      const lv = s.querySelector('a.level, .level');
      const good = !!(lv && /\bgood\b/.test(lv.className));          // žaidimas pažymi, kai galima statyti dabar
      out.push({ slot: aid, gid, lvl, uc, good });
    });
    return out;
  }

  const bInfo = (builds, gid) => {
    const m = builds.filter(x => x.gid === gid);
    if (!m.length) return { eff: 0, slot: null, uc: false };
    const best = m.sort((a, b) => b.lvl - a.lvl)[0];
    return { eff: best.lvl + (best.uc ? 1 : 0), slot: best.slot, uc: best.uc };
  };

  // ---------- Žingsnių praleidimas (kai neįmanomas) ----------
  const skipKey = k => DID + ':' + k;
  const isSkipped = k => (jget('skip', {})[skipKey(k)] || 0) > Date.now();
  function registerFail(k) {
    const f = jget('fails', {});
    f[skipKey(k)] = (f[skipKey(k)] || 0) + 1;
    if (f[skipKey(k)] >= FAIL_LIMIT) {
      const s = jget('skip', {});
      s[skipKey(k)] = Date.now() + SKIP_HOURS * 3600 * 1000;
      jset('skip', s);
      f[skipKey(k)] = 0;
      log('Žingsnis laikinai praleistas (neįmanomas?):', k);
    }
    jset('fails', f);
  }
  function clearFail(k) { const f = jget('fails', {}); delete f[skipKey(k)]; jset('fails', f); }

  // ---------- Sprendimas ----------
  const effLvl = f => f.lvl + (f.uc ? 1 : 0);

  // ANTRO KAIMO FOKUSAS: kol yra tik 1 kaimas ir nėra Rezidencijos 10 ar 3 įsikūrėjų – keliama TIK Rezidencija,
  // laukai, užpildai ir karių treniravimas sustabdyti (išimtis – sandėlis/klėtis, kai jau pilni)
  function settleFocus() {
    if (!SETTLE_FOCUS || allVillages().length > 1) return false;
    // įsijungia tik kai medienos/molio/geležies laukai vidutiniškai pasiekė SETTLE_FOCUS_FIELDS (naujame serveryje – ne iš karto)
    if (!vget('focusOn', false)) {
      const f = readFields(document).filter(x => x.gid !== 4);
      const avg = f.length ? f.reduce((a, x) => a + x.lvl, 0) / f.length : 0;
      if (avg < SETTLE_FOCUS_FIELDS) return false;
      vset('focusOn', true);                                           // vieną kartą įsijungęs – lieka iki 2 kaimo
      log('Antro kaimo fokusas įjungtas (laukai vidutiniškai', avg.toFixed(1) + ')');
    }
    const lv = vget('blv', {}) || {};
    return (lv[25] || 0) < 10 || (stGet().have || 0) < 3;
  }
  // Įkūrus 2 kaimą: 1 kaime EI_RUSH_H val. nieko nestatom – visi resursai Imperatoriaus raiteliams (ir žvalgams)
  const EI_RUSH_ON = false;           // 12 val. statybų užšaldymas 1 kaime po 2 kaimo įkūrimo – IŠJUNGTAS (tinka ne visoms situacijoms; gyvai 1 kaimas be naudos stovėjo ~12 val.)
  function eiRush() {
    if (!EI_RUSH_ON) return false;
    if (ROLE !== 'RESOURCE_START' || allVillages().length < 2) return false;
    if (!EI_TRAIN_ROLES.includes(ROLE)) return false;
    let t0 = vget('eiRushStart', 0);
    if (!t0) { t0 = Date.now(); vset('eiRushStart', t0); log('EI kepimas: 1 kaime statybos sustabdytos', EI_RUSH_H, 'val.'); }
    return Date.now() < t0 + EI_RUSH_H * 3600000;
  }
  // Pigus užpildas (žr. CHEAP_FILL): tik pastatai, kurių plane reikės aukštesnio lygio; pigiausias pirma
  // slėptuvių nebeliesti (nekelti, nestatyti): griaunama dėl vietos arba ką tik trūko vietos plano pastatui
  // v22.16: kiek laisvų vietų reikia dar NEPASTATYTIEMS plano pastatams (slėptuvės jų neužima). Susibūrimo vieta (39) ir siena (40) turi savo vietas – neskaičiuojam.
  function reservedSlots(builds) {
    const want = new Set();
    for (const st of PLAN) { if (!st.b || !B[st.b]) continue; const g = B[st.b].gid; if (g === 16 || g === 31 || g === 23) continue; const rc = roleCap(st.b); if (rc < 99 && rc <= 0) continue; want.add(g); }
    return [...want].filter(g => !builds.some(x => x.gid === g)).length;
  }
  const crannyOff = () => (vget('crannyDropped', false) || Date.now() - (vget('needSlot', 0) || 0) < 6 * 3600000);   // v21.89: def (RESOURCE) kaimuose slėptuvės visada statomos/keliamos iki 4×10
  function cheapFill(builds, have, EARLY) {
    const np = vget('nextPlanB', null); if (!np) return null;
    const pc = bCost(np.gid, np.lvl); if (!pc) return null;
    const pSum = pc.reduce((a, v) => a + v, 0);
    const k = np.gid + ':' + np.lvl;
    let spent = vget('cheapSpent', { k: '', sum: 0 });
    if (spent.k !== k) spent = { k, sum: 0 };                                  // naujas laukiamas pastatas – skaičiuojam iš naujo
    const planMax = {};
    for (const st of PLAN) if (st.b && B[st.b]) planMax[B[st.b].gid] = Math.max(planMax[B[st.b].gid] || 0, st.l);
    planMax[23] = Math.max(planMax[23] || 0, CRANNY_N[ROLE] ? 10 : 5);         // slėptuvės – pigi apsauga nuo plėšimų po apsaugos pabaigos
    const lvlCap = gid => Math.min(planMax[gid] || 0, EARLY ? EARLY_BLD_MAX : FILLER_MAX_LVL, gidCap(gid));
    const fits = c => c && c.reduce((a, v) => a + v, 0) <= pSum * CHEAP_FILL_SHARE && spent.sum + c.reduce((a, v) => a + v, 0) <= pSum * CHEAP_FILL_TOTAL && c.every((v, i) => have[i] >= v);
    const opts = [];
    for (const x of builds) {                                                 // esami pastatai
      if (!(x.gid > 0) || x.uc || !x.good || x.gid === np.gid || isSkipped('cheap' + x.slot) || (x.gid === 23 && crannyOff())) continue;
      if (x.gid === 23 && ROLE === 'RESOURCE' && !(vget('planDoneTs', 0)) && builds.filter(y => y.gid === 23).sort((a, b) => b.lvl - a.lvl || a.slot - b.slot)[0] !== x) continue;   // v22.64: kol statoma – užpildu keliama tik 1 (aukščiausia) slėptuvė
      if (x.lvl >= lvlCap(x.gid)) continue;
      const c = bCost(x.gid, x.lvl + 1);
      if (fits(c)) opts.push({ c, r: { lane: 'building', kind: 'upgrade', slot: x.slot, gid: x.gid, key: 'cheap' + x.slot, desc: `pigus užpildas: pastatas #${x.slot} → ${x.lvl + 1} (laukiant ${Object.keys(B).find(n => B[n].gid === np.gid) || np.gid} ${np.lvl})` } });
    }
    // laisvos vietos, kurių reikės dar nepastatytiems plano pastatams – jų slėptuvės neužima
    const freeSlots = builds.filter(x => x.slot <= 38 && x.gid === 0);
    const missingPlan = reservedSlots(builds);
    for (const [g, req] of Object.entries(CHEAP_NEW)) {                       // nauji (jų dar nėra), jei plane jų reikės
      const gid = +g;
      if (!planMax[gid] || isSkipped('cheapNew' + gid)) continue;
      const have = builds.filter(x => x.gid === gid);
      if (gid === 23) {                                                       // slėptuvės: 2-as kaimas – iki 2, resursiniai – iki 4
        if (crannyOff()) continue;
        if (have.length >= (CRANNY_N[ROLE] || 1)) continue;
        if (ROLE === 'RESOURCE' && have.length >= 1 && !(vget('planDoneTs', 0))) continue;   // v22.64: kol kaimas statomas – antra slėptuvė nestatoma
        if (have.some(x => x.lvl < 10 && !x.uc) && have.length) continue;     // nauja – tik kai esamos jau 10
        if (freeSlots.length - missingPlan < 1) continue;                     // vieta reikalinga plano pastatams
        if (ROLE !== 'RESOURCE' && Date.now() - (vget('needSlot', 0) || 0) < 6 * 3600000) continue;  // ką tik trūko vietos – naujų nestatom (def kaime slėptuvės visada)
      } else if (have.length) continue;
      if (!req.every(([rg, rl]) => bInfo(builds, rg).eff >= rl)) continue;
      const slot = (freeSlots[0] || {}).slot;
      if (!slot) continue;
      const c = bCost(gid, 1);
      const def = Object.values(B).find(d => d.gid === gid);
      if (fits(c)) opts.push({ c, r: { lane: 'building', kind: 'new', slot, gid, cat: def.cat, key: 'cheapNew' + gid, desc: `pigus užpildas: naujas pastatas ${gid} (vieta ${slot})` } });
    }
    if (!opts.length) return null;
    opts.sort((a, b) => a.c.reduce((p, v) => p + v, 0) - b.c.reduce((p, v) => p + v, 0));
    const best = opts[0];
    vset('cheapSpent', { k, sum: spent.sum + best.c.reduce((a, v) => a + v, 0) });   // (įrašoma iš anksto; nepavykus – vis tiek saugu, tik mažiau užpildo)
    return best.r;
  }
  // ---- FERMŲ GRŪDAI (v21.60): kada fermoje reikia kelti grūdų lauką ----
  // visų kaimų grūdų balansas (lentelės „Gamyba per val.“ grūdų eilutė = gamyba − gyventojų ir karių valgymas): kiekvieno kaimo – iš paskutinio apsilankymo (≤ CROP_DATA_MAX_MIN), šio – dabar.
  // Jei kurio nors kaimo duomenų nėra – null (nespręsti). Karių skaičiaus atskirai nereikia: jų valgymas jau įskaičiuotas balanse.
  function empireCropNet() {
    const st = jget('villStock', {}) || {}, now = Date.now(), all = allVillages();
    if (all.length < 2) return null;
    let sum = 0, hasHammer = false, known = 0;
    for (const d of all) {
      if (roleOf(d) === 'HAMMER') hasHammer = true;
      let net = String(d) === String(DID) ? cropNet() : null;
      const t = st[d];
      // v22.85: duomenys iki 12 val. senumo; trūkstant kelių kaimų – suma iš likusių (≥ 75 % kaimų), anksčiau vienas pasenęs kaimas viską išjungdavo
      if (net === null && t && t.prod && t.prod.length >= 4 && now - t.ts <= 12 * 3600000) net = t.prod[3];
      if (net === null || isNaN(net)) continue;
      sum += net; known++;
    }
    if (known < Math.ceil(0.75 * all.length)) return null;
    return { sum, hasHammer, known };
  }
  // v22.41: Travian (romėnų) reikalavimai NAUJAM pastatui – tikrinami pagal jau baigtus lygius (statomas laukas/pastatas dar nesiskaito).
  //         Anksčiau „plano eilėje pirmyn“ bandydavo Akademiją be Kareivinių 3, Lentpjūvę – kol laukas dar statomas iki 10: 4 nesėkmės → 6 val. praleidimas
  const GAME_REQ = { 5: [['F', 1, 10], [15, 5]], 6: [['F', 2, 10], [15, 5]], 7: [['F', 3, 10], [15, 5]], 8: [['F', 4, 5]], 9: [['F', 4, 10], [15, 5], [8, 5]],
    13: [[15, 3], [22, 1]], 17: [[15, 3], [10, 1], [11, 1]], 19: [[15, 3], [16, 1]], 20: [[13, 3], [22, 5]], 21: [[15, 5], [22, 10]], 22: [[15, 3], [19, 3]],
    24: [[15, 10], [22, 10]], 25: [[15, 5]], 26: [[15, 5], [18, 1]], 37: [[15, 3], [16, 1]], 18: [[15, 1]], 46: [[15, 10], [22, 15]] };   // v22.83: Ligoninė
  function gameReqOk(gid, fields, builds) {
    const done = g => Math.max(0, ...builds.filter(x => x.gid === g).map(x => x.lvl || 0));
    return (GAME_REQ[gid] || []).every(r => r[0] === 'F' ? fields.some(f => f.gid === r[1] && (f.lvl || 0) >= r[2]) : done(r[0]) >= r[1]);
  }
  function resCropWhy(builds, have, caps) {
    try {                                                                    // a) kitam plano pastatui trūksta būtent grūdų (ir jų gamyba per lėta)
      const np = vget('nextPlanB', null);
      if (np && bInfo(builds, np.gid).eff + 1 === np.lvl) {
        const c = bCost(np.gid, np.lvl);
        if (c && c[3] > have[3] && c[3] <= (caps.g || 0)) {
          const lack = k => (c[k] - have[k]) / c[k], net = cropNet();
          const waitH = net !== null && net > 0 ? (c[3] - have[3]) / net : Infinity;
          if (lack(3) > Math.max(lack(0), lack(1), lack(2)) && waitH > CROP_WAIT_H) return `pastatui trūksta grūdų ${have[3]}/${c[3]}`;
        }
      }
    } catch (e) {}
    // v22.39: c) pastatytas DEF kaimas nebegali gaminti legionierių – juos riboja grūdų balansas (kiekvienas legionierius valgo 1/val.) → kelti grūdų laukus iki RES_CROP_MAX
    if (Date.now() - (vget('defArmyCropTs', 0) || 0) < 6 * 3600000) return 'legionierių gamybą riboja grūdai';
    const e = empireCropNet();                                               // b) visų kaimų grūdų gamyba nepakankama (HAMMER valgo)
    if (e && e.hasHammer && e.sum < CROP_EMPIRE_MARGIN) return `visų kaimų grūdų balansas ${e.sum}/val.`;
    return null;
  }
  function decide(fields, builds, have, caps, free, blockedB) {
    { const ds = demoActiveSlot(); if (ds) builds = builds.map(x => String(x.slot) === String(ds) ? { ...x, good: false, demo: true } : x); }   // v22.35: griaunamas – nekeliamas atgal
    const FOCUS = settleFocus() || eiRush();
    const fieldLaneFree = free.field;
    const grainFull = CROP_SKIP_WHEN_FULL && Array.isArray(have) && caps && have[3] > CROP_FULL_FILL * (caps.g || 1);   // grūdų sandėlis pilnokas – grūdų laukų nekeliam
    // NAUJAS KAIMAS (ne 1-as): kol medienos/molio/geležies laukai vidutiniškai < EARLY_FIELDS_UNTIL – pastatai tik iki EARLY_BLD_MAX lygio
    // (Gyvenamasis – iki 10), kad resursai eitų laukams; kai kaimas pats save išlaiko – aukštesni lygiai
    const nonCrop = fields.filter(f => f.gid !== 4);
    const avgNC = nonCrop.length ? nonCrop.reduce((a, f) => a + effLvl(f), 0) / nonCrop.length : 0;
    // v21.60: fermose (RESOURCE) pastatai NEBELAUKIA laukų – kaimas turi pasistatyti kuo greičiau, statoma nuolat pagal planą
    const EARLY = ROLE !== 'RESOURCE_START' && ROLE !== 'RESOURCE' && avgNC < EARLY_FIELDS_UNTIL;
    if (FOCUS) free = { ...free, field: false };
    const res = {};
    const done = { field: !free.field, building: !free.building || blockedB };

    // 1) Sandėlis / svirnas pilnas – kelti pirmiausia
    if (!done.building) {
      const emergencies = [
        { key: 'WAREHOUSE', full: Math.max(have[0], have[1], have[2]) >= caps.w * STORAGE_LIMIT },
        { key: 'GRANARY', full: have[3] >= caps.g * STORAGE_LIMIT },
      ];
      for (const e of emergencies) {
        if (!e.full) continue;
        const info = bInfo(builds, B[e.key].gid);
        const k = 'EMERG_' + e.key;
        if (info.slot && !info.uc && info.eff < Math.min(MAX_STORAGE_LEVEL, roleCap(e.key)) && !isSkipped(k)) {   // v22.03: ir rolės riba (DEF: sandėlis 17, klėtis 19)
          res.building = { lane: 'building', kind: 'upgrade', slot: info.slot, gid: B[e.key].gid, key: k, desc: `${e.key} → ${info.eff + 1} (pilnas)` };
          done.building = true;
          break;
        }
      }
    }

    // 1a) v22.38: ilga Kareivinių eilė – kelti Kareivines (greitesnis treniravimas), iki rolės ribos
    if (!done.building) {
      const qB = ((vget('qEnd', {}) || {})[19] || 0) - Date.now(), info = bInfo(builds, 19);
      if (qB > BARRACKS_Q_H * 3600000 && info.slot && !info.uc && info.eff < roleCap('BARRACKS') && !isSkipped('BARRACKS_Q')) {
        res.building = { lane: 'building', kind: 'upgrade', slot: info.slot, gid: 19, key: 'BARRACKS_Q', desc: `BARRACKS → ${info.eff + 1} (eilė ${Math.round(qB / 3600000)} val.)` };
        done.building = true;
      }
    }

    // 1b) Grūdų balansas per mažas – kelti žemiausią grūdų lauką (1 kaimo starto plane ir HAMMER, kur grūdai sąmoningai atsilieka;
    //     v21.60: ir fermose – pagal poreikį: grūdų trūksta kaimo laisviems grūdams, plano pastatui ar visų kaimų gamybai (resCropWhy), iki RES_CROP_MAX)
    // v22.85: VISŲ KAIMŲ GRŪDŲ BALANSAS MINUSINIS → visuose kaimuose (bet kokia rolė) nuolat keliami grūdų laukai (iki 10; kaime su Rūmais – iki 20),
    //         nepaisant pilnos klėties ir DEF ribos RES_CROP_MAX; pastatų eilėje – Malūnas 5 ir Kepykla 5 (jei yra vieta ir tenkinami reikalavimai)
    const empDef = (() => { try { const e = empireCropNet(); return e && e.sum < CROP_EMPIRE_MARGIN ? e.sum : null; } catch (er) { return null; } })();
    if (empDef !== null && !FOCUS) {
      const cropCap = bInfo(builds, 26).eff > 0 ? 20 : 10;
      if (!done.field) {
        const ok = fields.filter(f => f.gid === 4 && !f.uc && f.good && !isSkipped('f' + f.slot) && effLvl(f) < cropCap).sort((a, b) => a.lvl - b.lvl);
        if (ok.length) { const t = ok[0]; res.field = { lane: 'field', kind: 'upgrade', slot: t.slot, gid: 4, key: 'f' + t.slot, desc: `grūdų laukas #${t.slot} → ${t.lvl + 1} (visų kaimų grūdų balansas ${empDef}/val.)` }; done.field = true; }
      }
      if (!done.building) for (const [nm, gid] of [['GRAIN_MILL', 8], ['BAKERY', 9]]) {
        const info = bInfo(builds, gid), key = 'EMP_' + nm;
        if (info.eff >= 5 || info.uc || isSkipped(key)) continue;
        if (info.slot) { res.building = { lane: 'building', kind: 'upgrade', slot: info.slot, gid, key, desc: `${nm} → ${info.eff + 1} (grūdų minusas)` }; done.building = true; break; }
        const slot = (builds.filter(x => x.slot <= 38 && x.gid === 0)[0] || {}).slot;
        if (slot && gameReqOk(gid, fields, builds)) { res.building = { lane: 'building', kind: 'new', slot, gid, cat: 3, key, desc: `nauja: ${nm} (grūdų minusas)` }; done.building = true; break; }
      }
    }
    if (!FOCUS && !done.field && (PLAN === PLAN_START || ROLE === 'HAMMER' || ROLE === 'RESOURCE') && typeof document !== 'undefined') {
      const fc = cropBalance();                                              // ma\u017eesn\u0117 i\u0161 \u201elaisv\u0173 gr\u016bd\u0173\u201c ir lentel\u0117s gr\u016bd\u0173 gamybos (\u017er. cropNet)
      // Grūdų gamyba pagal laukų lygius (įskaitant statomus) – santykis su kitų žaliavų vidurkiu
      const prod = [0, 0, 0, 0];
      for (const f of fields) prod[f.gid - 1] += FIELD_PROD[Math.min(effLvl(f), 20)] || 0;
      const avgOther = (prod[0] + prod[1] + prod[2]) / 3;
      const lowRatio = ROLE === 'HAMMER' ? (avgOther > 0 && prod[3] < HAMMER_CROP_RATIO * avgOther)
                                         : ROLE === 'RESOURCE' ? (avgOther > 0 && prod[3] < RES_CROP_RATIO * avgOther) : (!RACE_MODE && avgOther > 0 && prod[3] < CROP_RATIO * avgOther);
      const resWhy = ROLE === 'RESOURCE' ? resCropWhy(builds, have, caps) : null;
      if (!grainFull && ((fc !== null && !isNaN(fc) && fc < FREE_CROP_MIN) || lowRatio || resWhy)) {
        const ok = fields.filter(f => f.gid === 4 && !f.uc && f.good && !isSkipped('f' + f.slot) && (ROLE !== 'RESOURCE' || effLvl(f) < RES_CROP_MAX)).sort((a, b) => a.lvl - b.lvl);
        if (ok.length) {
          const t = ok[0];
          res.field = { lane: 'field', kind: 'upgrade', slot: t.slot, gid: 4, key: 'f' + t.slot, desc: `grūdų laukas #${t.slot} → ${t.lvl + 1} (` + (lowRatio ? `grūdų ${Math.round(100 * prod[3] / avgOther)} % kitų` : (fc !== null && !isNaN(fc) && fc < FREE_CROP_MIN) ? `laisvi grūdai ${fc}` : resWhy) + ')' };
          done.field = true;
        }
      }
    }

    // 1c) Prieš nakties pauzę: sandėlis turi tilpti pauzės metu prigamintus resursus (~6 val.), kitaip gamyba sustos ties riba
    let nightWH = false;
    if (!FOCUS && NIGHT_PAUSE && typeof document !== 'undefined' && hoursToPauseStart() <= 8) {
      const prodNow = [...document.querySelectorAll('#production .num')].map(e => parseInt(e.textContent.replace(/[^\d-]/g, ''), 10) || 0);
      const info = bInfo(builds, B.WAREHOUSE.gid);
      if (info.slot && info.eff < Math.min(MAX_STORAGE_LEVEL, roleCap('WAREHOUSE')) && [0, 1, 2].some(i => (prodNow[i] || 0) * NIGHT_STORE_H > caps.w * 0.9)) {
        nightWH = true;
        if (!done.building && !info.uc && !isSkipped('NIGHT_WH')) {
          res.building = { lane: 'building', kind: 'upgrade', slot: info.slot, gid: B.WAREHOUSE.gid, key: 'NIGHT_WH', desc: `WAREHOUSE → ${info.eff + 1} (prieš nakties pauzę)` };
          done.building = true;
        } else if (blockedB && !info.uc) { /* resursų dar nepakanka – laukiam, užpildo nekeliam */ }
      }
    }

    // 1d) v22.87: sandėlis / klėtis per mažai net ilgiausiai dienos pertraukai (+ ratui): gamyba × STORE_BREAK_H > 90 % talpos → kelti (ir klėtį – grūdams)
    if (!FOCUS && !done.building && typeof document !== 'undefined') {
      const pn = [...document.querySelectorAll('#production .num')].map(e => parseInt(clean(e.textContent).replace(/[^\d-]/g, ''), 10) || 0), hB = LONG_BREAK[1] / 60 + 0.5;
      for (const [key, ks, cap] of [['WAREHOUSE', [0, 1, 2], caps.w], ['GRANARY', [3], caps.g]]) {
        const info = bInfo(builds, B[key].gid);
        if (!cap || !info.slot || info.uc || info.eff >= Math.min(MAX_STORAGE_LEVEL, roleCap(key)) || isSkipped('BRK_' + key)) continue;
        if (ks.some(k => (pn[k] || 0) * hB > cap * 0.9)) { res.building = { lane: 'building', kind: 'upgrade', slot: info.slot, gid: B[key].gid, key: 'BRK_' + key, desc: `${key} → ${info.eff + 1} (per ${hB.toFixed(1)} val. pertrauką prisipildytų)` }; done.building = true; break; }
      }
    }

    // 2) Planas
    // Lenktynių režime laukai negali „bėgti į priekį“: imami tik laukų žingsniai iki pirmo neįvykdyto pastato žingsnio
    // Rezidencija ir Rūmai viename kaime negalimi kartu: jei Rezidencija jau stovi (pvz. kaimas tapo HAMMER) – Rūmų žingsniai praleidžiami
    // (nestabdo pastatų linijos – statoma toliau pagal planą); ir atvirkščiai – jei Rūmai stovi, Rezidencijos žingsnių nėra
    const noPalace = bInfo(builds, 26).eff === 0 && bInfo(builds, 25).eff > 0;
    const noResid = bInfo(builds, 25).eff === 0 && bInfo(builds, 26).eff > 0;
    const stepImpossible = st => (st.b === 'PALACE' && noPalace) || (st.b === 'RESIDENCE' && noResid);
    let raceCut = Infinity;
    if (RACE_MODE) {
      const unfinished = [];
      PLAN.forEach((st, i) => { if (st.b && !stepImpossible(st) && !(st.gate && !st.gate.every(g => fields.some(f => f.gid === g && effLvl(f) >= 10))) && !(st.needs && !st.needs.every(([g, l]) => bInfo(builds, g).eff >= l)) && !(st.early && !EARLY_RESIDENCE) && B[st.b] && bInfo(builds, B[st.b].gid).eff < Math.min(roleCap(st.b), st.b === 'MAIN' ? Math.min(st.l, mainMax()) : (st.b === 'RESIDENCE' || st.b === 'PALACE') ? Math.min(st.l, EXPANSION_MAX_LVL) : st.l)) unfinished.push(i); });   // apriboti žingsniai (Gyvenamasis, Rezidencija) neblokuoja laukų
      raceCut = unfinished.length > RACE_FIELD_AHEAD ? unfinished[RACE_FIELD_AHEAD] : Infinity;   // laukai gali bėgti keliais pastatų žingsniais pirmiau
    }
    // Romėnai stato dvi linijas vienu metu: jei laukų linijai iki lenktynių ribos nebėra darbo, antru ėjimu imami tolesni laukų žingsniai –
    // laukų linija niekada nestovi tuščia (resursų pirmenybę vis tiek lemia 60 % taisyklė)
    let headWait = null;
    const sumC = c => c.reduce((a, b) => a + b, 0);
    for (const pass of [0, 1]) {
    if (pass === 1 && !(ROMAN && !done.field && raceCut !== Infinity)) break;
    for (const [si, step] of PLAN.entries()) {
      if (step.early && !EARLY_RESIDENCE) continue;
      if (stepImpossible(step)) continue;                               // Rūmai ↔ Rezidencija vienas kitą išskiria – žingsnis praleidžiamas, statoma toliau
      if (step.b === 'CRANNY' && crannyOff()) continue;                 // slėptuvė griaunama dėl vietos – plane nebestatoma
      if (step.gate && !step.gate.every(g => fields.some(f => f.gid === g && effLvl(f) >= 10))) continue;   // bonus pastatas – tik kai tos žaliavos bent vienas laukas jau 10
      if (step.needs && !step.needs.every(([g, l]) => bInfo(builds, g).eff >= l)) continue;                  // žaidimo reikalavimai (pvz. Gyvenamasis 5) – kitaip būtų „Mygtuko nėra“ ir 6 val. praleidimas
      if (step.b && B[step.b] && !bInfo(builds, B[step.b].gid).slot && !gameReqOk(B[step.b].gid, fields, builds)) continue;   // v22.41: naujam pastatui – Travian reikalavimai pagal JAU BAIGTUS lygius (ne statomus)
      if (FOCUS && (step.f || step.b !== 'RESIDENCE' || eiRush())) continue;
      if ((step.b === 'RESIDENCE' || step.b === 'PALACE') && step.l > EXPANSION_MAX_LVL) continue;   // Rezidencija/Rūmai – ne aukščiau 10
      let stepL = step.l;
      { const rc = roleCap(step.b); if (rc < 99) { if (rc <= 0) continue; if (step.l > rc && bInfo(builds, B[step.b].gid).eff >= rc) continue; stepL = Math.min(stepL, rc); } }   // tavo ribos (ROLE_CAPS)
      if (step.b === 'MAIN') { const mm = mainMax(); if (step.l > mm && bInfo(builds, 15).eff >= mm) continue; stepL = Math.min(stepL, mm); }   // Gyvenamasis: fermose iki 10, 1–2 kaime iki 15
      if (EARLY && step.b && step.b !== 'MAIN' && step.l > EARLY_BLD_MAX) {
        const curL = B[step.b] ? bInfo(builds, B[step.b].gid).eff : 0;
        if (curL >= EARLY_BLD_MAX) continue;                           // šis žingsnis – vėliau, kai laukai pakils
        stepL = EARLY_BLD_MAX;                                          // kol kas – tik iki 5
      }
      if (pass === 0 && step.f && si > raceCut) continue;
      if (pass === 1 && !step.f) continue;
      if (done.field && done.building) break;
      if (step.f) {
        if (done.field) continue;
        const pool = (step.only ? fields.filter(f => step.only.includes(f.gid)) : fields).filter(f => !(SKIP_CROP_FIELDS && f.gid === 4 && !(step.only && step.only.includes(4))))   /* v22.40: grūdų laukas iki 10 – Kepyklos reikalavimas */.filter(f => !(ROLE === 'HAMMER' && f.gid !== 4 && effLvl(f) >= HAMMER_FIELD_MAX));   // Hammer: mediena/molis/geležis iki 8
        if (!pool.length) continue;
        const need = step.count ? Math.min(step.count, pool.length) : pool.length;
        if (pool.filter(f => effLvl(f) >= step.f).length >= need) continue;   // žingsnis jau įvykdytas
        let cand = pool.filter(f => effLvl(f) < step.f);
        if (step.count) cand.sort((a, b) => effLvl(b) - effLvl(a));            // pratęsti jau aukščiausią
        if (step.order) {
          for (const g of step.order) {
            const c = cand.filter(f => f.gid === g);
            if (c.length) { cand = c; break; }
          }
        }
        done.field = true;                                                      // eilė išspręsta: veiksmas arba laukiama resursų
        const ok = cand.filter(f => !f.uc && f.good && !isSkipped('f' + f.slot));
        if (!ok.length) { if (!ROMAN) return { wait: true, desc: `laukiama resursų laukams iki ${step.f}` }; continue; }
        // Lyginimas: pirmiausia keliamas laukas tos žaliavos, kurios sandėlyje santykinai mažiausiai (lygis – tik antras kriterijus, ±1 lygio leidžiama)
        const fill = g => have[g - 1] / ((g === 4 ? caps.g : caps.w) || 1);
        if (!step.count) ok.sort((a, b) => (Math.abs(a.lvl - b.lvl) > 1 ? a.lvl - b.lvl : 0) || (fill(a.gid) - fill(b.gid)) || (a.lvl - b.lvl));
        const t = ok[0];
        res.field = { lane: 'field', kind: 'upgrade', slot: t.slot, gid: t.gid, key: 'f' + t.slot, desc: `laukas #${t.slot} → ${t.lvl + 1}` };
      } else {
        if (done.building) continue;
        const def = B[step.b];
        if (!def) continue;
        const key = step.b + step.l;
        if (isSkipped(key)) continue;
        const info = bInfo(builds, def.gid);
        if (info.eff >= stepL) continue;
        done.building = true;
        if (info.uc) { if (!ROMAN) return { wait: true, desc: `${step.b} statoma` }; continue; }
        if (!headWait) vset('nextPlanB', { gid: def.gid, lvl: info.eff + 1 });       // laukiamas plano pastatas – pigaus užpildo palyginimui
        if (info.slot) {
          res.building = { lane: 'building', kind: 'upgrade', slot: info.slot, gid: def.gid, key, desc: `${step.b} → ${info.eff + 1}` };
        } else {
          const slot = def.slot ? ((builds.find(x => x.slot === def.slot) || {}).gid === 0 ? def.slot : null)
                                : (builds.filter(x => x.slot <= 38 && x.gid === 0)[0] || {}).slot;
          if (!slot) { if (step.b === 'EMBASSY' && ROLE !== 'RESOURCE') { done.building = false; continue; }   // v21.68: ne DEF kaime Ambasados dėlei vietos neatlaisvinam; v22.35: done.building atstatomas – anksčiau užblokuodavo VISUS tolesnius plano pastatus
            log('Nėra laisvos vietos:', step.b); vset('needSlot', Date.now()); done.building = false; continue; }
          res.building = { lane: 'building', kind: 'new', slot, gid: def.gid, cat: def.cat, key, desc: `nauja: ${step.b} (vieta ${slot})` };
        }
        if (!FOCUS && defCount() >= SKIP_AHEAD_MIN_DEFF && res.building && res.building.key === key && have) {
          const cst = bCost(def.gid, res.building.kind === 'upgrade' ? info.eff + 1 : 1);
          let tres = [0, 0, 0, 0]; try { tres = trainReserve(); } catch (e) {}
          const aff = !cst || cst.every((v, i) => have[i] - (tres[i] || 0) >= v);
          if (!headWait) { if (!aff) { headWait = { act: res.building, cst, step: step.b + ' ' + step.l }; res.building = undefined; done.building = false; } }
          else if (aff && cst && sumC(cst) <= SKIP_AHEAD_FRAC * sumC(headWait.cst)) {
            const sg = headWait.step + '>' + key; if (vget('skipSig', '') !== sg) { vset('skipSig', sg); log(`Plano eilė: „${headWait.step}“ dar neužtenka resursų – keliu kitą plano pastatą: ${res.building.desc}`); }
            res.building = { ...res.building, desc: res.building.desc + ' (plano eilėje pirmyn – laukiantis per brangus)' };
          } else { res.building = undefined; done.building = false; }
        }
      }
      if (!ROMAN && (res.field || res.building)) break;
    }
    }
    if (headWait && !res.building) { res.building = headWait.act; done.building = true; }   // nėra ką statyti pirmyn – laukiam plano pastato kaip anksčiau
    if (!res.field && !res.building && !done.field && !done.building) res.complete = true;
    res.planDone = !FOCUS && !done.field && !done.building;                 // plano žingsnių nebeliko (laukai ir pastatai iki ribų) – kaimas pastatytas
    // EI KEPIMAS: kai grūdų balansas per mažas naujiems EI – keliam žemiausią grūdų lauką (statybos kitur – sustabdytos)
    if (eiRush() && fieldLaneFree && !res.field && typeof document !== 'undefined') {
      const fcEl = document.getElementById('stockBarFreeCrop');
      const fc = fcEl ? parseInt(clean(fcEl.textContent).replace(/[^\d-]/g, ''), 10) : 0;
      if (fc < RUSH_CROP_FC) {
        const cf = fields.filter(f => f.gid === 4 && !f.uc && !isSkipped('f' + f.slot)).sort((a, b) => a.lvl - b.lvl);
        const t = cf.find(f => f.good);
        if (t) res.field = { lane: 'field', kind: 'upgrade', slot: t.slot, gid: 4, key: 'f' + t.slot, desc: `EI kepimas: grūdų laukas #${t.slot} → ${t.lvl + 1} (balansas ${fc})` };
      }
    }
    // Grūdų laukai po truputį – kai sandėlis ≥ 60 % ir laukų eilė dabar neturi ką daryti (ar plano laukui dar trūksta)
    if (!FOCUS && !grainFull && CROP_SURPLUS_ROLES.includes(ROLE) && fieldLaneFree && !res.field && (Math.max(have[0], have[1], have[2]) / (caps.w || 1) >= CROP_SURPLUS_FILL || (res.planDone && drainWanted(true)))) {   // pastatytas kaimas siunčia viską į HAMMER – grūdų laukui resursai atidedami (drainChore)
      const cf = fields.filter(f => f.gid === 4 && !f.uc && f.good && effLvl(f) < CROP_SURPLUS_MAX && !isSkipped('f' + f.slot)).sort((a, b) => a.lvl - b.lvl)[0];
      if (cf) { res.field = { lane: 'field', kind: 'upgrade', slot: cf.slot, gid: 4, key: 'f' + cf.slot, desc: `grūdų laukas #${cf.slot} → ${cf.lvl + 1} (perteklius)` }; res.complete = false; }
    }
    if (FOCUS && !res.building) { res.complete = false; res.desc = eiRush() ? 'EI kepimas – statybos sustabdytos' : 'antras kaimas: laukiu resursų Rezidencijai / įsikūrėjams'; }

    // v21.89: DEF (RESOURCE) kaimuose užtikrinam 4 slėptuves iki 10 lygio – laisvą statybų laiką pirmiau skiriam joms (apsauga nuo plėšimų), o ne sandėlio užpildui
    if (ROLE === 'RESOURCE' && avgNC >= RES_CRANNY_FROM && free.building && !FOCUS && !nightWH && !(res.building && res.building.kind === 'new')) {   // slėptuvės pirmiau už plano PAKĖLIMUS (ne už naujus esminius pastatus)
      const crN = res.planDone ? (CRANNY_N.RESOURCE || 4) : 1;            // v22.64: kol kaimas statomas – tik 1 slėptuvė iki 10; likusios – kai plano pastatai (turgus, siena…) baigti
      const crs = builds.filter(x => x.gid === 23 && !x.demo).sort((a, b) => b.lvl - a.lvl || a.slot - b.slot).slice(0, crN).filter(x => x.good && !x.uc);   // v22.35: keliamos tik 4 aukščiausios (perteklinės – griaunamos, kai reikia vietos)
      const low = crs.filter(x => x.lvl < 10).sort((a, b) => a.lvl - b.lvl)[0];
      let cc = null;
      if (low) { const c = bCost(23, low.lvl + 1); if (c && c.every((v, i) => have[i] >= v)) cc = { lane: 'building', kind: 'upgrade', slot: low.slot, gid: 23, key: 'cran' + low.slot, desc: `slėptuvė #${low.slot} → ${low.lvl + 1}` }; }
      else if (crs.length < crN && !crannyOff()) { const fs = builds.filter(x => x.slot <= 38 && x.gid === 0).length > reservedSlots(builds) ? builds.find(x => x.slot <= 38 && x.gid === 0) : null; if (fs) { const c = bCost(23, 1); if (c && c.every((v, i) => have[i] >= v)) cc = { lane: 'building', kind: 'new', slot: fs.slot, gid: 23, cat: 1, key: 'cranNew', desc: `nauja slėptuvė (vieta ${fs.slot})` }; } }
      if (cc) { res.building = cc; res.complete = false; }
    }
    // 3) Užpildas: plano pastatui (atnaujinimui) dabar nepakanka resursų – kelti pigiausią įmanomą esamą pastatą
    if (FILLER && !FOCUS && free.building && !nightWH && !(res.planDone && drainWanted(true))) {   // pastatytas kaimas – užpildų nebestatom, resursai keliauja į HAMMER
      const plannedSlot = res.building && res.building.kind === 'upgrade' ? builds.find(x => x.slot === res.building.slot) : null;
      const plannedBlocked = blockedB || (plannedSlot && !plannedSlot.good) || (!res.building && !res.complete);
      if (plannedBlocked && !(res.building && res.building.kind === 'new')) {
        // Kiti užpildai (slėptuvė, turgus…) – tik kai sandėlis ≥60 %, kitaip resursai taupomi lenktynių pastatui
        // Pirmenybė Gyvenamajam pastatui (gid 15): jis greitina visas statybas, todėl laisvas pastatų linijos laikas pirmiausia jam
        // …bet tik tiek, kiek leidžia laukai: Gyvenamasis ≤ vidutinis medienos/molio/geležies laukų lygis + MAIN_OVER_FIELDS (kitaip per brangus)
        const rf = fields.filter(f => f.gid !== 4), avgF = rf.length ? rf.reduce((a, f) => a + effLvl(f), 0) / rf.length : 0;
        const mainCap = Math.min(MAIN_FILL_MAX, Math.floor(avgF) + MAIN_OVER_FIELDS, mainMax());
        const mainB = builds.find(x => x.gid === 15 && x.good && !x.uc && x.lvl < mainCap && !isSkipped('fill' + x.slot));
        const whF = Math.max(have[0], have[1], have[2]) / (caps.w || 1);
        const fill = mainB || (whF >= LANE_SPLIT) && builds.filter(x => x.gid > 0 && x.good && !x.uc && FILLER_GIDS.includes(x.gid) && !(x.gid === 23 && crannyOff()) && x.lvl < (EARLY ? Math.min(EARLY_BLD_MAX, FILLER_MAX_LVL) : (x.gid === 17 ? MARKET_MAX : FILLER_MAX_LVL)) && x.lvl < gidCap(x.gid) && !isSkipped('fill' + x.slot))
                           .sort((a, b) => a.lvl - b.lvl)[0];
        if (fill) res.building = { lane: 'building', kind: 'upgrade', slot: fill.slot, gid: fill.gid, key: 'fill' + fill.slot, desc: `užpildas: pastatas #${fill.slot} → ${fill.lvl + 1}` };
        else if (CHEAP_FILL) { const ch = cheapFill(builds, have, EARLY); if (ch) res.building = ch; }
      }
    }
    if (ROLE === 'HAMMER' && !hmOver10() && res.field) { const tf = fields.find(f => f.slot === res.field.slot); if (tf && effLvl(tf) >= 10) res.field = null; }   // v21.98: Hammer – laukai ne aukščiau 10 (jungiklis meniu)
    // v22.41: TALPOS AKLAVIETĖ – jei pasirinktas pastatas ar laukas kainuoja daugiau, nei telpa į sandėlį/klėtį (pvz. Sandėlis 14 – 1975 grūdų, o klėtis 800),
    //         jis niekada netaps įperkamas ir užblokuos eilę. Tada pastatų eilėje – ribojanti talpa (Klėtis / Sandėlis), naujas ar pakėlimas
    try {
      if (caps && caps.w && caps.g && !blockedB) {
        const costOf = a => { if (!a) return null; if (a.lane === 'field') { const f = fields.find(x => x.slot === a.slot); return f ? bCost(f.gid, effLvl(f) + 1) : null; } const b = builds.find(x => x.slot === a.slot); return bCost(a.gid || (b && b.gid), ((b && b.gid) ? b.lvl : 0) + 1); };
        let needG = false, needW = false;
        for (const a of [res.building, res.field]) { const c = costOf(a); if (!c) continue; if (c[3] > caps.g) needG = true; if (Math.max(c[0], c[1], c[2]) > caps.w) needW = true; }
        const pick = (gid, why) => {
          const cur = builds.filter(x => x.gid === gid).sort((a, b) => b.lvl - a.lvl)[0];
          if (cur) { if (cur.uc || !cur.good || cur.lvl >= Math.min(MAX_STORAGE_LEVEL, roleCap(gid === 10 ? 'WAREHOUSE' : 'GRANARY'))) return null; const c = bCost(gid, cur.lvl + 1); if (c[3] > caps.g || Math.max(c[0], c[1], c[2]) > caps.w) return null; return { lane: 'building', kind: 'upgrade', slot: cur.slot, gid, key: 'cap' + gid, desc: `${gid === 10 ? 'WAREHOUSE' : 'GRANARY'} → ${cur.lvl + 1} (${why})` }; }
          const fs = builds.find(x => x.slot <= 38 && x.gid === 0); return fs ? { lane: 'building', kind: 'new', slot: fs.slot, gid, cat: 1, key: 'cap' + gid, desc: `nauja: ${gid === 10 ? 'WAREHOUSE' : 'GRANARY'} (${why})` } : null;
        };
        const fix = (needG && pick(11, 'kitam statiniui netelpa grūdai')) || (needW && pick(10, 'kitam statiniui netelpa žaliavos'));
        if (fix && free.building && !(res.building && res.building.gid === fix.gid)) { res.building = fix; res.complete = false; }
        // v22.42: GRŪDŲ AKLAVIETĖ – pasirinktam statiniui trūksta BŪTENT grūdų, o jų gamyba tokia maža, kad laukti > CROP_STUCK_H val. (kitos žaliavos – greičiau):
        //         laukų eilėje – žemiausias grūdų laukas (nepriklausomai nuo kitų grūdų taisyklių / nustatymų)
        const net = cropNet();
        if (fieldLaneFree && !grainFull && !(res.field && fields.find(f => f.slot === res.field.slot && f.gid === 4)) && Array.isArray(have)) {
          const prodR = [...document.querySelectorAll('#production .num')].map(e => parseInt(String(e.textContent).replace(/−/g, '-').replace(/[^\d-]/g, ''), 10) || 0);
          const waitOf = (c, k) => c[k] <= have[k] ? 0 : ((k === 3 ? net : prodR[k]) > 0 ? (c[k] - have[k]) / (k === 3 ? net : prodR[k]) : Infinity);
          let stuck = false;
          for (const a of [res.building, res.field]) {
            const c = costOf(a); if (!c) continue;
            const wc = waitOf(c, 3), wo = Math.max(waitOf(c, 0), waitOf(c, 1), waitOf(c, 2));
            if (wc > CROP_STUCK_H && wc > wo * 1.5) stuck = true;
          }
          if (stuck) {
            const cf = fields.filter(f => f.gid === 4 && !f.uc && f.good && !isSkipped('f' + f.slot) && (ROLE !== 'RESOURCE' || effLvl(f) < RES_CROP_MAX)).sort((a, b) => a.lvl - b.lvl)[0];
            if (cf) { res.field = { lane: 'field', kind: 'upgrade', slot: cf.slot, gid: 4, key: 'f' + cf.slot, desc: `grūdų laukas #${cf.slot} → ${cf.lvl + 1} (statiniui trūksta grūdų – gamyba per maža)` }; res.complete = false; }
          }
        }
      }
    } catch (e) {}
    return res;
  }

  // ---------- Puslapiai ----------
  function minTimer() {
    let min = Infinity;
    document.querySelectorAll('.buildingList .timer').forEach(t => {
      const v = parseInt(t.getAttribute('value'), 10);
      if (v > 0 && v < min) min = v;
    });
    return min;
  }

  const chorePending = name => GM_getValue('chore', '') === name && Date.now() - (GM_getValue('choreTs', 0) || 0) < 120000;
  // ---- ATSIGAVIMAS po ilgos tylos: kai skriptas ilgai nedirbo (>15 min.), visi darbai „subręsta“ vienu metu. Kad žmogus to nedarytų per minutę,
  //      kelias minutes atliekamas ne daugiau kaip vienas veiksmas per ~70–160 s (statyba, užduotys, bonusai, darbai kitur) ----
  const CHORE_MAX_GAP_MIN = 6, CHORE_STARVE_MIN = 12, CHORE_SESS_MIN = 6;
  const choreStarvedNow = () => { const t = GM_getValue('fullChoreTs', 0) || 0, tv = vget('fullChoreTs', 0) || 0; return (!!t && Date.now() - t > CHORE_STARVE_MIN * 60000) || (MILITARY_ROLES.includes(ROLE) && !!tv && Date.now() - tv > CHORE_STARVE_MIN * 60000); };   // v22.60/62
  // Ar šiame dorf1 cikle pirma vykdyti šalutinius darbus (true), ar statyti (false)? Kariniame kaime – statyboms pirmenybė, darbams – bent kas CHORE_MAX_GAP_MIN min. ir reidų serijoje.
  function choreTurn() {
    if (choreStarvedNow()) return true;                                    // v22.60: įprasti darbai seniai nevyko – šis ciklas jiems
    if (!MILITARY_ROLES.includes(ROLE)) return Math.random() < 0.25;
    const burst = Date.now() < (vget('raidBurst', 0) || 0), run = vget('choreRun', 0) || 0;
    const choreGap = Date.now() - (vget('choreAt', 0) || 0);
    return (!vget('choreLast', false) && choreGap > CHORE_MAX_GAP_MIN * 60000) || (burst && run < 2);
  }
  const WARM_SILENCE_MIN = 15, WARM_MIN = [6, 10], WARM_GAP = [35, 90];     // (buvo 10–16 min. ir 70–160 s – po kiekvienos pertraukos statybos vilkdavosi ~minutę už veiksmą)
  const warming = () => Date.now() < (GM_getValue('warmUntil', 0) || 0) && !wakeActive() && Date.now() > (GM_getValue('rushUntil', 0) || 0);
  // Grąžina, kiek sekundžių dar reikia palaukti iki kito leistino veiksmo (0 – galima dirbti)
  function warmCheck() {
    const now = Date.now(), prev = GM_getValue('lastDorf1', 0) || 0, sil = now - prev;
    GM_setValue('lastDorf1', now);
    if (sil > WARM_SILENCE_MIN * 60000 && now > (GM_getValue('warmUntil', 0) || 0) && attackInMin() >= 30 && !wakeActive()) {
      GM_setValue('warmUntil', now + rand(...WARM_MIN) * 60000); GM_setValue('warmGate', 0);
      log(`Atsigavimas po ${prev ? Math.round(sil / 60000) + ' min.' : 'paleidimo'} tylos: ${WARM_MIN[0]}–${WARM_MIN[1]} min. veiksmai retai (vienas per ~${WARM_GAP[0]}–${WARM_GAP[1]} s)`);
    }
    const gate = GM_getValue('warmGate', 0) || 0;
    return warming() && attackInMin() >= 30 && now < gate ? (gate - now) / 1000 : 0;
  }
  function warmMark() { if (warming()) GM_setValue('warmGate', Date.now() + rand(...WARM_GAP) * 1000); }
  // „Kelias per meniu“: iš kaimo vaizdo (dorf1) kartais pirma užeinam į centrą (dorf2), tik tada į tikslą – kaip žmogus spaudinėdamas meniu
  const HOP_CHANCE = 0.5;
  // Perėjimas „paspaudžiant nuorodą“: jei puslapyje yra matoma nuoroda į tą patį adresą (meniu, kaimų sąrašas…), ją spaudžiam (hClick);
  // jei nėra (ar paspaudimas nieko nepadarė per 6 s) – paprastas perėjimas adresu. Serveriui skirtumo nėra (ta pati užklausa su tuo pačiu Referer).
  const normUrl = u => { try { const x = new URL(u, location.origin); if (x.origin !== location.origin) return null; return PATHN(x.pathname) + '?' + [...x.searchParams.entries()].map(([k, v]) => (x.pathname === '/building' && k === 'id' ? 'gid' : k) + '=' + v).sort().join('&'); } catch (e) { return null; } };
  function navTo(url) {
    if (waveBusy()) return;                                              // v21.91: bangos langas – puslapio nekeičiam
    let link = null;
    try {
      const want = normUrl(url);
      if (want) link = [...document.querySelectorAll('a[href]')].find(a => {
        const h = a.getAttribute('href') || '';
        return !/^(javascript:|#)/i.test(h) && a.target !== '_blank' && a.getClientRects().length > 0 && normUrl(h) === want;
      }) || null;
    } catch (e) { link = null; }
    if (!link) { location.href = url; return; }
    const here = location.href;
    try { hClick(link); } catch (e) { location.href = url; return; }
    setTimeout(() => { if (location.href === here) location.href = url; }, 6000);
  }
  function goVia(url) {
    if (PATHN(location.pathname).includes('dorf1') && /^\/(build\.php|karte\.php|hero|report|alliance|statistics)/.test(url) && Math.random() < HOP_CHANCE) {
      GM_setValue('hop', JSON.stringify({ url, ts: Date.now() })); navTo('/dorf2.php'); return;
    }
    navTo(url);
  }
  function hopArrive() {
    let h = null; try { h = JSON.parse(GM_getValue('hop', '')); } catch (e) {}
    if (!h) return false;
    GM_setValue('hop', '');
    if (Date.now() - h.ts > 90000 || !PATHN(location.pathname).includes('dorf2')) return false;
    GM_setValue('choreTs', Date.now()); GM_setValue('navTs', Date.now());
    later(rand(3, 9), () => { GM_setValue('choreTs', Date.now()); GM_setValue('navTs', Date.now()); navTo(h.url); });
    return true;
  }
  // Puslapio „skaitymo“ laikas: informatyvesni puslapiai – ilgiau
  const dwell = () => { const p = PATHN(location.pathname); return /report|alliance|statistics/.test(p) ? 1.6 : /karte/.test(p) ? 1.4 : /build|hero/.test(p) ? 1.3 : /dorf2/.test(p) ? 1.2 : 1; };
  const startChore = (name, url) => {
    GM_setValue('chore', name); GM_setValue('choreTs', Date.now());
    setStatus('einu: ' + name);
    warmMark();
    later(humanDelay() * dwell(), () => { GM_setValue('choreTs', Date.now()); GM_setValue('navTs', Date.now()); goVia(url); });
  };
  const finishChore = () => { GM_setValue('chore', ''); later(rand(3, 8) * dwell(), () => (navTo('/dorf1.php'))); };

  // ===== PUSLAPIAI SKAITOMI TIK JUOS ATIDARANT – KAIP ŽMOGUS =====
  // Joks žaidimo puslapis nebeskaitomas fone (fetch). Kai kuriai funkcijai reikia puslapio (ataskaitų, susibūrimo vietos, aljanso, centro…),
  // jis įrašomas į „lankytinų“ eilę; skriptas jį tikrai ATIDARO naršyklėje, kelias sekundes „paskaito“, išsaugo turinį ir eina toliau.
  // Funkcijos naudoja išsaugotą kopiją (navDoc), jei ji pakankamai šviežia; jei ne – kitą kartą (kai puslapis bus aplankytas).
  const NAV_KEEP = 45, NAV_WANT_MAX = 12, VISIT_RUN_MAX = 6;
  const VILL_PAGE = p => /^\/(dorf\d|build\.php)/.test(p);
  function navKey(u, did) {
    const x = new URL(u, location.origin), p = new URLSearchParams(x.search); p.delete('newdid');
    if (x.pathname === '/building' && p.get('id') && !p.get('gid')) { p.set('gid', p.get('id')); p.delete('id'); }   // naujas adresas /building?id=<gid>
    if (PATHN(x.pathname) === '/build.php' && p.get('id') === '39' && !p.get('gid')) { p.delete('id'); p.set('gid', '16'); }   // susibūrimo vieta = vieta 39
    if (PATHN(x.pathname) === '/build.php' && p.get('gid') === '16' && !p.get('tt')) p.set('tt', '1');                       // be skirtuko – „Apžvalga“
    const q = [...p.entries()].map(e => e[0] + '=' + e[1]).sort().join('&');
    return (VILL_PAGE(PATHN(x.pathname)) ? String(did || DID) + '@' : '') + PATHN(x.pathname) + (q ? '?' + q : '');
  }
  const navIdx = () => jget('navIdx', {}) || {};
  function navGet(u, maxMin) {
    const k = navKey(u), t = navIdx()[k];
    if (!t || Date.now() - t > maxMin * 60000) return null;
    return jget('navP:' + k, null);
  }
  function navDoc(u, maxMin, want = true) {
    const e = navGet(u, maxMin);
    if (e && e.html !== undefined) return new DOMParser().parseFromString(e.html || '', 'text/html');   // tuščia – atidaryta, bet nieko nebuvo (nekartojam)
    if (want) navWant(u);
    return null;
  }
  function navWant(u, prio = 0) {
    const k = navKey(u), q = (jget('navWant', []) || []).filter(w => Date.now() - w.ts < 3 * 3600000);
    const ex = q.find(w => w.k === k);
    if (ex) { if (prio > (ex.prio || 0)) { ex.prio = prio; jset('navWant', q); } return; }
    if (q.length >= NAV_WANT_MAX && prio <= 0) return;                    // per daug laukiančių – įrašys kitą kartą
    q.push({ k, u, did: VILL_PAGE(PATHN(new URL(u, location.origin).pathname)) ? String(DID) : '', ts: Date.now(), prio });
    jset('navWant', q);
  }
  const navPending = u => (jget('navWant', []) || []).some(w => w.k === navKey(u));
  function navSave(k, data) {
    const idx = navIdx(); idx[k] = Date.now();
    jset('navP:' + k, { ts: idx[k], ...data });
    const old = Object.keys(idx).sort((a, b) => idx[b] - idx[a]).slice(NAV_KEEP);
    for (const x of old) { delete idx[x]; try { GM_deleteValue('navP:' + x); } catch (e) {} }
    jset('navIdx', idx);
    jset('navWant', (jget('navWant', []) || []).filter(w => w.k !== k));
  }
  // Centro (dorf2) pastatai saugomi kaip sąrašas; statomų pastatų skaičius – kad dorf1 eilei pasikeitus centras būtų atidarytas iš naujo
  const FIELD_NAMES = /Medžio kirtavietė|Molio karjeras|Geležies kasykla|Grūdų laukas|Woodcutter|Clay Pit|Iron Mine|Cropland/i;
  // v22.45: TRAVIAN PLUS – žaidimas kiekviename puslapyje įrašo goldFeatures.travianPlus.isActive. Su Plus statybų eilėje +1 vieta (laukui ARBA pastatui):
  //         romėnams 1 laukas + 1 pastatas + 1 eilėje, kitoms gentims 1 + 1 eilėje
  function plusOn() {
    try {
      const m = document.documentElement.innerHTML.match(/"travianPlus"\s*:\s*\{\s*"isActive"\s*:\s*(true|false)/);
      if (m) { const v = m[1] === 'true', o = GM_getValue('plusOn', null); if (!o || o.v !== v) log('Travian Plus:', v ? 'ĮJUNGTAS (statybų eilėje +1 vieta)' : 'išjungtas'); GM_setValue('plusOn', { v, ts: Date.now() }); return v; }
      const o = GM_getValue('plusOn', null); return !!(o && o.v && Date.now() - o.ts < 6 * 3600000);
    } catch (e) { return false; }
  }
  const qCap = () => (ROMAN ? 2 : 1) + (plusOn() ? 1 : 0);                 // kiek statybų gali būti eilėje vienu metu
  // kurios linijos laisvos: be Plus – romėnams laukas ir pastatas po vieną; su Plus – viena papildoma vieta bet kuriai linijai (bet ne daugiau 2 vienoje)
  function laneFree(fields, builds, qLen, qb) {
    if (!ROMAN) return { field: qLen < qCap(), building: qLen < qCap() };
    const qf = qLen - qb, extra = plusOn() && qLen < qCap();
    const ucF = fields.filter(f => f.uc).length, ucB = builds.filter(b => b.uc).length;
    const nf = Math.max(qf, ucF), nb = Math.max(qb, ucB);                  // gyva eilė (dorf1) arba centro kopija – kas daugiau
    return { field: nf === 0 || (extra && nf < 2), building: nb === 0 || (extra && nb < 2) };
  }
  const qBuildCount = () => [...document.querySelectorAll('.buildingList ul li')].filter(li => !FIELD_NAMES.test(clean((li.querySelector('.name') || li).textContent).replace(/\s+/g, ' '))).length;
  function navPageData() {
    if (/^\/dorf2\.php/.test(PATHN(location.pathname))) {
      const builds = readBuildings(document);
      return builds.length ? { builds, uc: builds.filter(b => b.uc).length } : null;
    }
    const c = document.getElementById('content') || document.getElementById('villageContent');
    return c ? { html: c.outerHTML } : null;
  }
  // Atidarius bet kurį puslapį: jei jo laukiama arba tai centras / susibūrimo vieta – išsaugoti (žmogus juos ir taip dažnai mato)
  function navCapture() {
    try {
      const k = navKey(PATHN(location.pathname) + LOCS());
      const want = (jget('navWant', []) || []).some(w => w.k === k);
      const auto = /^\/dorf2\.php/.test(PATHN(location.pathname)) || /@\/build\.php\?gid=16&tt=1$/.test(k);
      if (!want && !auto) return;
      const d = navPageData(); if (d) navSave(k, d);
    } catch (e) { log('Puslapio išsaugojimo klaida:', e && e.message); }
  }
  // v23.03: ATASKAITOS – parsiunčiamos fone (fetch), ne atidarant kiekvieną puslapį: gyvai ~4 ataskaitų puslapiai per minutę „skaitymui“ (įkėlimas + 2–7 s).
  //  Parsiųstas puslapis išsaugomas taip pat, kaip atidarytas (navSave → repDoc), todėl visa kita logika nesikeičia.
  const VISIT_FETCH_MAX = 4;    // v23.04: ne daugiau 4 per kartą, kas 3–8 s
  let visitFetchBusy = false;
  async function visitFetchReports() {
    if (visitFetchBusy) return 0;
    const q = (jget('navWant', []) || []).filter(w => Date.now() - w.ts < 3 * 3600000 && /^\/report/.test(PATHN(new URL(w.u, location.origin).pathname)) && !w.did)
      .sort((a, b) => (b.prio || 0) - (a.prio || 0) || a.ts - b.ts).slice(0, VISIT_FETCH_MAX);
    if (!q.length) return 0;
    visitFetchBusy = true; let n = 0;
    try {
      for (const w of q) {
        await sleep(rand(...REP_GAP), true);
        const r = await fetch(w.u, { credentials: 'include' }); if (!r.ok) { navSave(w.k, { html: '' }); continue; }
        const d = new DOMParser().parseFromString(await r.text(), 'text/html'), c = d.getElementById('content');
        navSave(w.k, { html: c ? c.outerHTML : '' }); n++;
      }
      if (n) log(`Ataskaitos parsiųstos fone: ${n}`);
    } catch (e) { log('Ataskaitų parsiuntimo klaida:', e && e.message); }
    finally { visitFetchBusy = false; }
    return n;
  }
  function visitGo(w) {
    jset('visitTarget', { k: w.k, u: w.u });
    startChore('visit', w.u);
  }
  function visitNext() {
    const q = (jget('navWant', []) || []).filter(w => Date.now() - w.ts < 3 * 3600000 && (!w.did || w.did === String(DID)));
    return q.sort((a, b) => (b.prio || 0) - (a.prio || 0) || a.ts - b.ts)[0] || null;
  }
  // Iš karto atidaryti reikalingą puslapį (pvz. centrą prieš statant, susibūrimo vietą artėjant puolimui)
  function navGo(u, prio = 9) { navWant(u, prio); visitGo({ k: navKey(u), u }); }
  // Darbų cikle: aplankyti laukiančius puslapius – po kelis iš eilės (kaip žmogus, skaitantis ataskaitas), paskui duoti eilę kitiems darbams
  function visitChore() {
    const w = visitNext();
    if (!w) { GM_setValue('visitRun', 0); return false; }
    if ((GM_getValue('visitRun', 0) || 0) >= VISIT_RUN_MAX) { GM_setValue('visitRun', 0); return false; }
    // v23.05: ataskaitos – parsiunčiamos čia pat (fone), skriptas palaukia, kol baigs (v23.03–04 paleista „šalia“ nutrūkdavo, nes puslapis iškart keisdavosi)
    if (/^\/report/.test(PATHN(new URL(w.u, location.origin).pathname)) && !w.did) {
      GM_setValue('visitRun', (GM_getValue('visitRun', 0) || 0) + 1);
      setStatus('skaitau ataskaitas (fone)');
      visitFetchReports().catch(() => 0).then(n => { if (!n) navSave(w.k, { html: '' }); later(rand(1, 3), () => navTo('/dorf1.php')); });
      return true;
    }
    visitGo(w);
    return true;
  }
  async function onVisit() {
    GM_setValue('chore', '');
    const t = jget('visitTarget', null), kHere = navKey(PATHN(location.pathname) + LOCS());
    if (t && t.k !== kHere) {                                              // nukreipė kitur (pvz. ataskaita ištrinta) – išsaugom kaip yra, kad nekartotų
      const d = navPageData(); navSave(t.k, d || { html: '' });
    }
    if (t && !navIdx()[t.k]) navSave(t.k, { html: '' });                  // nepavyko perskaityti – nebandyti be galo
    await sleep(rand(1500, 4500));                                        // „skaito“
    try { window.scrollBy(0, rand(80, 400)); } catch (e) {}
    await sleep(rand(800, 2500));
    GM_setValue('visitRun', (GM_getValue('visitRun', 0) || 0) + 1);
    const n = visitNext();
    if (n && (GM_getValue('visitRun', 0) || 0) < VISIT_RUN_MAX) return visitGo(n);
    return finishChore();
  }

  // Grąžina true, jei nukreipė į kitą puslapį (nuotykiai, užduotys, kuprinė)
  // Puslapio ženklai: žvaigždutė ant herojaus (naujas lygis) ir žalias skaičius ant nuotykių mygtuko
  const heroStar = () => { const e = document.querySelector('i.levelUp'); return !!(e && e.offsetParent && /show/.test(e.className)); };
  const advBadge = () => { const e = document.querySelector('a.adventure.attention, a.adventure .attention'); return !!(e && (e.offsetParent || e.closest('a'))); };

  const questBadge = () => { const e = document.querySelector('.newQuestSpeechBubble'); return !!(e && e.offsetParent); };

  // Artėjantis puolimas į kaimą (dorf1 „Incoming troops“ – raudonas puolimas)
  function attackInMin() {
    const mv = document.querySelector('#movements');
    if (mv) {
      // DIAGNOSTIKA: pirmą kartą (ir kai pasikeičia sudėtis) pamačius judėjimų bloką – į žurnalą trumpa santrauka (klasės, piktogramos, laikmatis),
      // kad būtų galima patikrinti, ar skriptas teisingai atpažįsta puolimus / reidus / pastiprinimus
      try {
        const rows = [...mv.querySelectorAll('tr')].slice(0, 8).map(tr => {
          const imgs = [...tr.querySelectorAll('img, i')].map(i => String(i.className).trim().replace(/\s+/g, '.')).filter(Boolean).slice(0, 3).join('+');
          const tm = tr.querySelector('.timer[value]');
          return `${String(tr.className).trim().replace(/\s+/g, '.') || '-'}|${imgs || '-'}|${tm ? 'laikm.' + tm.getAttribute('value') : '-'}|"${clean(tr.textContent || '').trim().replace(/\d+/g, '#').slice(0, 45)}"`;
        });
        const sig = mv.tagName + '.' + String(mv.className).trim().replace(/\s+/g, '.') + ' :: ' + rows.map(r => r.replace(/laikm\.\d+/, 'laikm.')).join(' ;; ');
        if (sig !== GM_getValue('mvDiagSig', '') && Date.now() - (GM_getValue('mvDiagTs', 0) || 0) > 5 * 60000) {
          GM_setValue('mvDiagSig', sig); GM_setValue('mvDiagTs', Date.now());
          log('JUDĖJIMAI (diagnostika):', mv.tagName + '#' + mv.id + (mv.className ? '.' + String(mv.className).trim().replace(/\s+/g, '.') : ''), '→', rows.length + ' eil.:', rows.join(' ;; '));
        }
      } catch (e) {}
      let best = Infinity;
      for (const tr of mv.querySelectorAll('tr')) {
        if (!tr.querySelector('img.att1, .a1')) continue;
        const t = tr.querySelector('.timer[value]');
        if (t) best = Math.min(best, (+t.getAttribute('value') || 0) / 60);
      }
      GM_setValue('attackAt@' + DID, isFinite(best) ? Date.now() + best * 60000 : 0);
      return best;
    }
    const at = GM_getValue('attackAt@' + DID, 0) || 0, inc = (jget('incoming', {}) || {})[DID] || 0;
    const m = Math.min(at > Date.now() ? (at - Date.now()) / 60000 : Infinity, inc > Date.now() ? (inc - Date.now()) / 60000 : Infinity);
    return m;
  }
  // Herojus NIEKUR neišeina, kai į jo kaimą žinomas artėjantis puolimas (≤ 4 val.) – jis gina kaimą
  // v22.52: herojus „#troops“ sąraše matomas ir ten, kur jis tik pastiprinimas (išsiųstas ginti) – todėl tai tik atsarginis būdas, kol namų kaimas nežinomas.
  // Tikrasis namų kaimas skaitomas iš žaidimo API (hero.homeVillage.id) – žr. heroHomeApi()
  function noteHeroHome() { try { if (!GM_getValue('heroHomeApiTs', 0) && [...document.querySelectorAll('#troops img.unit')].some(i => /\buhero\b/.test(i.className))) GM_setValue('heroHomeDid', String(DID)); } catch (e) {} }
  const heroHold = () => attackInMin() < 240 || waveHold(DID, true) || (() => { const t = (jget('incoming', {}) || {})[DID]; return !!(t && t > Date.now() - 5 * 60000); })();

  // Gamybos +15 % (8 val.) per reklamą: atidaro parduotuvę ir paspaudžia VIENĄ violetinį „Activate“ (video)
  // Parduotuvės atidarymas: anglų k. buvo mygtukas „Open shop“; lietuviškame serveryje – auksinė ikona a.shop (atsidaro skirtukas „Pirkti auksinius“, reikia „Galimybės“)
  const findShopOpen = () => [...document.querySelectorAll('button')].find(b => b.offsetParent && /^\s*open shop\s*$/i.test(b.textContent)) || [...document.querySelectorAll('a.shop')].find(a => a.offsetParent);
  async function shopOptionsTab() {
    const sh = [...document.querySelectorAll('.paymentShopV5')].find(e => e.offsetParent); if (!sh) return;
    const tabs = [...sh.querySelectorAll('a.tabItem')];
    const tb = tabs.find(e => /galimyb|features|options|möglichkeit/i.test(e.textContent)) || tabs[tabs.length - 1];
    if (tb && !tb.classList.contains('active')) { hClick(tb); await sleep(rand(1200, 2200)); }
  }
  function prodBonusChore() {
    if (!PROD_VIDEO || !VIDEO_BOOST || !GM_getValue('videoBoost', true)) return false;
    if (Date.now() < (GM_getValue('prodBonusNext', 0) || 0) || Date.now() < (GM_getValue('videoOffUntil', 0) || 0)) return false;
    const open = findShopOpen();
    if (!open) { GM_setValue('prodBonusNext', Date.now() + rand(30, 60) * 60000); return false; }
    GM_setValue('prodBonusNext', Date.now() + rand(40, 70) * 60000); warmMark();
    runProdBonus(open);
    return true;
  }
  async function runProdBonus(open) {
    setStatus('tikrinu gamybos bonusus (+15 %)');
    await sleep(humanDelay() * 1000);
    const lt = { lumber: 'mediena', clay: 'molis', iron: 'geležis', crop: 'grūdai' };
    let done = 0;
    for (let round = 0; round < 4; round++) {                      // kaip žmogus: prisėdęs uždeda visus iš eilės
      const shopOpen = () => [...document.querySelectorAll('.paymentShopV5')].some(e => e.offsetParent);
      if (!shopOpen()) {
        const ob = findShopOpen() || (round === 0 ? open : null);
        if (!ob) break;
        hClick(ob);
        await sleep(rand(2500, 4000));
      }
      await shopOptionsTab();
      const boxes = [...document.querySelectorAll('.paymentShopV5 .advantagesBonusBox')].filter(b => /(lumber|clay|iron|crop)ProductionBonus/.test(b.className));
      const have = [1, 2, 3, 4].map(i => num(document.getElementById('l' + i)));
      const idx = { lumber: 0, clay: 1, iron: 2, crop: 3 };
      const kind = b => b.className.match(/(lumber|clay|iron|crop)/)[1];
      boxes.sort((a, b) => have[idx[kind(a)]] - have[idx[kind(b)]]);       // pirmiausia – trūkstamiausia žaliava
      let vb = null, which = '';
      for (const box of boxes) {
        const b = box.querySelector('.bonusVideo button.purple');             // tik video mygtukas, auksinių – niekada
        if (b && b.offsetParent && !b.disabled && !/disabled|gold/.test(b.className)) { vb = b; which = kind(box); break; }
      }
      if (!vb) break;
      hClick(vb);
      log('Gamybos reklama:', lt[which]);
      setStatus(`žiūrima reklama: ${lt[which]} +15 % 8 val.`);
      await sleep(rand(...VIDEO_WAIT) * 1000);
      const vd = document.querySelector('.videoFeatureVideoDialog');
      if (vd && vd.offsetParent) {
        GM_setValue('videoOffUntil', Date.now() + 2 * 3600 * 1000);
        setStatus('reklamos langas neužsidarė – reklamos išjungtos 2 val.');
        return later(rand(60, 120), () => (navTo('/dorf1.php')));
      }
      done++;
      await sleep(rand(2000, 6000));
    }
    log(`Gamybos bonusai: aktyvuota ${done}`);
    setStatus(done ? `gamybos bonusai aktyvuoti: ${done}` : 'gamybos bonusai aktyvūs');
    await sleep(rand(1500, 3000));
    navTo('/dorf1.php');
  }

  // Tyrimai akademijoje: pirmiausia žvalgai (Equites Legati), tada plėšikai (Equites Imperatoris)
  const RESEARCH_BY_ROLE = {
    RESOURCE_START: [
      { key: 'imperatoris', re: /Equites Imperatoris|Imperatoriaus raitelis/i, need: { 22: 5, 20: 5 } },
      { key: 'legati', re: /Equites Legati|Raitas legatas/i, need: { 22: 5, 20: 1 }, after: 'imperatoris' },
    ],
    HAMMER: [
      { key: 'imperatoris', re: /Equites Imperatoris|Imperatoriaus raitelis/i, need: { 22: 5, 20: 5 } },
      { key: 'legati', re: /Equites Legati|Raitas legatas/i, need: { 22: 5, 20: 1 }, after: 'imperatoris' },
      { key: 'imperian', re: /\bImperian\b|Imperionas/i, need: { 22: 5, 13: 1 }, after: 'imperatoris' },
    ],
    RESOURCE: [],                                                    // fermose nieko netyrinėjam (Pretorijonų nebėra – ginamės legionieriais)
  };
  const RESEARCH = RESEARCH_BY_ROLE[ROLE] || [];
  // Tyrimų UŽSAKYMAI (rankiniu būdu iš „Statybų užsakymų“ lango): skriptas pats pakelia reikalingus pastatus ir tada ištiria. u = kario klasė žaidime (Romėnai: u1…u10)
  const RES_CAT = {
    praetorian: { name: 'Pretorionas', u: 'u2', re: /Pretorion|Praetorian/i, need: { 22: 1, 13: 1 } },
    imperian: { name: 'Imperionas', u: 'u3', re: /Imperion|Imperian/i, need: { 22: 5, 13: 1 } },
    legati: { name: 'Raitas legatas (žvalgas)', u: 'u4', re: /Equites Legati|Raitas legatas|Legat/i, need: { 22: 5, 20: 1 } },
    imperatoris: { name: 'Imperatoriaus raitelis', u: 'u5', re: /Equites Imperatoris|Imperatoriaus raitelis/i, need: { 22: 5, 20: 5 } },
    caesaris: { name: 'Cezario raitelis', u: 'u6', re: /Cezario raitel|Equites Caesaris/i, need: { 22: 15, 20: 10 } },
    ram: { name: 'Taranas', u: 'u7', re: /Taran|Battering ram|Mūšos avin/i, need: { 22: 10, 21: 1 } },
    catapult: { name: 'Ugninė katapulta', u: 'u8', re: /katapult|Fire catapult/i, need: { 22: 15, 21: 10 } },
    senator: { name: 'Senatorius', u: 'u9', re: /Senatori|Senator/i, need: { 22: 20, 16: 10 } },
  };
  const resOrd = (did = DID) => ((jget('resOrd', {}) || {})[String(did)] || []);
  function setResOrd(did, keys) { const o = jget('resOrd', {}) || {}; if (keys.length) o[String(did)] = keys; else delete o[String(did)]; jset('resOrd', o); }
  const resOrdPending = () => { let d = {}; try { d = resDone(); } catch (e) {} return resOrd().filter(k => RES_CAT[k] && !d[k]); };
  const researchList = () => [...RESEARCH, ...resOrd().map(k => RES_CAT[k] && { key: k, ...RES_CAT[k], ord: true }).filter(r => r && !RESEARCH.some(x => x.key === r.key))];
  // 1 kaimo tyrimai saugomi bendrame rakte (kaip iki šiol), kitų – atskirai kiekvienam kaimui
  // v22.83: tyrimai – kiekvieno kaimo atskirai (OFF kaimų gali būti keli). Senas bendras OFF įrašas vieną kartą perkeliamas į tuometinį (vienintelį) OFF kaimą.
  if (!GM_getValue('offMig2283', false)) { try {
    const offs = allVillages().filter(v => roleOf(v) === 'RESOURCE_START');
    if (offs.length === 1) { const d = String(offs[0]), r = jget('researched', null), fl = GM_getValue('flListId', 0);
      if (r && !GM_getValue('researched@' + d, '')) GM_setValue('researched@' + d, JSON.stringify(r));
      if (fl && !GM_getValue('flListIdV@' + d, 0)) GM_setValue('flListIdV@' + d, fl); }
    if (offs.length) GM_setValue('offMig2283', true);
  } catch (e) {} }
  const resDone = () => { try { return JSON.parse(vget('researched', '{}') || '{}'); } catch (e) { return {}; } };
  const resSave = d => vset('researched', JSON.stringify(d));
  const needOk = (r, lv) => Object.entries(r.need).every(([g, l]) => (lv[g] || 0) >= l);
  function researchChore() {
    if (Date.now() < (vget('researchNext', 0) || 0)) return false;
    const done = resDone();
    const lv = vget('blv', {}) || {};
    const next = researchList().find(r => !done[r.key] && (!r.after || done[r.after]) && needOk(r, lv));
    if (!next) return false;
    vset('researchNext', Date.now() + (next.ord ? rand(8, 15) : rand(30, 60)) * 60000);
    startChore('research', '/build.php?gid=22');
    return true;
  }
  async function onResearch() {
    GM_setValue('chore', '');
    await sleep(rand(2500, 5000));
    const done = resDone();
    const lv = vget('blv', {}) || {};
    const page = clean(document.body.innerText);
    for (const r of researchList()) {
      if (done[r.key] || !needOk(r, lv) || (r.after && !done[r.after])) continue;
      const blk = (r.u && document.querySelector('.research img.unit.' + r.u) && document.querySelector('.research img.unit.' + r.u).closest('.research')) || [...document.querySelectorAll('.research, .information, .action, .details, .troop, .innerTroopWrapper')]
        .filter(e => r.re.test(e.textContent)).sort((a, b) => a.textContent.length - b.textContent.length)[0];
      if (!blk) {
        if (!r.re.test(page) && !(r.u && document.querySelector('img.unit.' + r.u))) { done[r.key] = 1; resSave(done); if (r.ord) setResOrd(DID, resOrd().filter(k => k !== r.key)); log(`${r.key}: jau ištirta`); continue; }
        setStatus(`tyrimas: ${r.key} dar neprieinamas`); return finishChore();
      }
      let box = blk;
      for (let i = 0; i < 4 && box && !box.querySelector('button'); i++) box = box.parentElement;
      const btn = box && [...box.querySelectorAll('button')].find(b => /green/.test(b.className) && !b.disabled && !/disabled|gold/.test(b.className) && /research|tirti|išrasti|tyrin/i.test(b.textContent));
      if (!btn) { setStatus(`tyrimas: ${r.key} – dar negalima (resursai/reikalavimai arba vyksta kitas tyrimas)`); return finishChore(); }
      hClick(btn);
      log('Pradėtas tyrimas:', r.key);
      if (r.ord) { done[r.key] = 1; resSave(done); setResOrd(DID, resOrd().filter(k => k !== r.key)); }   // užsakytas tyrimas – pradėtas, užsakymas įvykdytas
      setStatus(`pradėtas tyrimas: ${r.key}`);
      vset('researchNext', Date.now() + rand(40, 90) * 60000);
      await sleep(rand(2000, 3500));
      return finishChore();
    }
    finishChore();
  }

  // ================= PLĖTIMASIS, PLĖŠIKAVIMAS, GYNYBA =================
  const ownVillageName = () => clean((document.querySelector('#sidebarBoxVillageList .listEntry.active .name') || {}).textContent || '').trim();
  const RE_EI = /(?:Equites Imperatoris|Imperatoriaus raitel\S*)/;
  const RE_LEG = /(?:Equites Legati|Rait\S* legat\S*)/;
  function homeTroops(re) {
    const t = clean((document.querySelector('#troops') || {}).innerText || '');
    const m = t.match(new RegExp('(\\d+)\\s+' + re.source, 'i'));
    return m ? +m[1] : 0;
  }
  const startChoreFast = (name, url) => {
    GM_setValue('chore', name); GM_setValue('choreTs', Date.now());
    setStatus('skubu: ' + name);
    later(rand(2, 6), () => { GM_setValue('choreTs', Date.now()); GM_setValue('navTs', Date.now()); navTo(url); });
  };

  // ---- Dienos užduotys: atidaryti langą ir paspausti „Collect rewards“, jei aktyvus ----
  function dailyChore() {
    if (Date.now() < (GM_getValue('dailyNext', 0) || 0)) return false;
    const a = [...document.querySelectorAll('a.dailyQuests')].find(x => x.offsetParent) || document.querySelector('a.dailyQuests');
    if (!a) return false;
    GM_setValue('dailyNext', Date.now() + rand(70, 130) * 60000); warmMark();
    (async () => {
      setStatus('tikrinu dienos užduotis');
      await sleep(humanDelay() * 1000);
      hClick(a);
      await sleep(rand(2000, 3500));
      const d = [...document.querySelectorAll('.dailyQuestsDialog')].find(e => e.offsetParent);
      const btn = d && [...d.querySelectorAll('button')].find(b => /collect|atsiimti|abholen/i.test(b.textContent) && !b.disabled && !/disabled/.test(b.className));
      if (btn) { hClick(btn); log('Dienos užduočių atlygis surinktas'); setStatus('dienos užduočių atlygis surinktas'); await sleep(rand(2000, 3500)); }
      navTo('/dorf1.php');
    })();
    return true;
  }

  // ---- Šventės rotušėje (maža šventė; didelė – kai rotušė 10 ir resursų daug) ----
  const CELEBRATE = true;
  function celebrationChore() {
    const lv = vget('blv', {}) || {};
    if (!CELEBRATE || !(lv[24] >= 1) || Date.now() < (vget('celebNext', 0) || 0)) return false;
    const cp = jget('cpInfo', null);
    if (settlerSaving() && !(cp && cp.need > 0)) return false;          // taupant – tik jei dar trūksta kultūros taškų (tada šventė kaip tik reikalinga)
    vset('celebNext', Date.now() + rand(10, 20) * 60000);               // šventė – kuo anksčiau: taškai gaunami jai pasibaigus
    startChore('celebrate', '/build.php?gid=24');
    return true;
  }
  async function onCelebrate() {
    GM_setValue('chore', '');
    await sleep(rand(2500, 5000));
    const page = clean(document.body.innerText);
    if (/(celebration|šventė).{0,40}(ends|in progress|running|läuft|vyksta|baigsis)|ends in/i.test(page) && document.querySelector('.under_progress, .timer')) {
      setStatus('šventė jau vyksta'); return finishChore();
    }
    // šventės blokai su žaliu mygtuku; mažoji – pirma, didžioji – tik jei rotušė ≥10 ir resursų užtenka su atsarga
    const blocks = [...document.querySelectorAll('.research, .information, .details, .celebration, div')].filter(e => /celebration|šventė/i.test(e.textContent) && e.querySelector('button') && e.textContent.length < 1500);
    const pick = re => blocks.filter(b => re.test(b.textContent)).sort((a, b) => a.textContent.length - b.textContent.length)[0];
    const lv = vget('blv', {}) || {};
    const have = [1, 2, 3, 4].map(i => num(document.getElementById('l' + i)));
    for (const [re, name] of [[/great celebration|didžioji šventė|didelė šventė/i, 'didelė'], [/small celebration|mažoji šventė|maža šventė/i, 'maža']]) {
      if (name === 'didelė' && (lv[24] || 0) < 10) continue;
      const blk = pick(re); if (!blk) continue;
      const nums = [...blk.querySelectorAll('*')].filter(e => e.children.length === 0 && /^[\s\u00a0\u2009\u202f\u202a-\u202e\u200e]*\d[\d\u202a-\u202e\u200e\u00a0\u2009\u202f ,.]*$/.test(e.textContent)).map(e => parseInt(e.textContent.replace(/\D/g, ''), 10) || 0);
      const cost = nums.slice(0, 4);
      if (cost.length === 4 && have.some((h, i) => h < cost[i] * (name === 'didelė' ? 1.3 : 1.0))) continue;
      const btn = [...blk.querySelectorAll('button')].find(b => /green/.test(b.className) && !b.disabled && !/disabled|gold/.test(b.className));
      if (!btn) continue;
      hClick(btn);
      log('Pradėta šventė:', name);
      setStatus(`pradėta ${name} šventė`);
      vset('celebNext', Date.now() + rand(60, 120) * 60000);
      await sleep(rand(2000, 3500));
      return finishChore();
    }
    setStatus('šventei dar trūksta resursų');
    finishChore();
  }

  // ---- Kultūros taškai (rezidencijos skirtukas „Culture points“) ----
  function cpChore() {
    const lv = vget('blv', {}) || {};
    if (!(CP_WATCH || expOn()) || !(lv[25] || lv[26]) || (Date.now() < (GM_getValue('cpNextG', 0) || 0) && ((jget('cpInfo', null) || {}).maxV || !expOn()))) return false;   // v22.68: senas įrašas be kaimų maksimumo – perskaityti iškart   // v22.50: auto plėtrai – kultūros taškai stebimi; v21.95: kultūros taškai – bendri visai paskyrai, todėl tikrinami VIENĄ kartą kas 10–13 val. (ne kiekviename kaime kas 1,5–2,5 val.)
    GM_setValue('cpNextG', Date.now() + (expOn() && cpEtaH() < 24 ? rand(60, 120) : rand(600, 780)) * 60000);   // v22.50: artėjant – dažniau
    startChore('cp', `/build.php?gid=${lv[25] ? 25 : 26}&s=2`);
    return true;
  }
  async function onCp() {
    GM_setValue('chore', '');
    await sleep(rand(2000, 4000));
    const t = clean(document.body.innerText).replace(/\s+/g, ' ');
    const numOf = re => parseInt(((t.match(re) || [])[1] || '').replace(/\D/g, ''), 10);
    const need = numOf(/(?:Culture points still needed|Vis dar trūksta kultūros taškų):?\s*([\d,. ]+)/i);
    const perDay = numOf(/(?:Total|Viso):?\s*([\d,. ]+)/i);
    const have = numOf(/(?:produced so far|Iki šiol sukaupti kultūros taškai):?\s*([\d,. ]+)/i);
    // v22.68: „Vis dar trūksta“ žaidimas rodo KITAM miestui VIRŠ dabartinio maksimumo. Jei kaimų mažiau nei „Maksimalus valdomų miestų skaičius“ –
    // naują kaimą galima kurti JAU DABAR (gyvai 04.12: 12/13 – taškų užteko, o skriptas laukė dar ~80 val.)
    const ownV = numOf(/(?:Jūsų miestų kiekis|Number of your villages|Your villages):?\s*([\d,. ]+)/i);
    const maxV = numOf(/(?:Maksimalus valdomų miestų skaičius|Maximum number of (?:controllable |)villages):?\s*([\d,. ]+)/i);
    if (!isNaN(need) && perDay > 0) {
      const free = maxV > 0 && ownV >= 0 && ownV < maxV;
      const etaH = free ? 0 : need / perDay * 24;
      jset('cpInfo', { need: free ? 0 : need, perDay, have, ts: Date.now(), etaH, ownV, maxV });
      log(free ? `Kultūros taškai: kaimų ${ownV} iš ${maxV} – naują kaimą galima kurti jau dabar` : `Kultūros taškai: turima ${have}, trūksta ${need}, per dieną ${perDay} (~${Math.round(etaH)} val.)`);
      setStatus(free ? `kultūros taškai: galima ${maxV - ownV} nauj. kaimas(-ai) dabar` : `kultūros taškai: trūksta ${need} (~${Math.round(etaH)} val.)`);
    }
    finishChore();
  }
  function cpEtaH() { const c = jget('cpInfo', null); if (!c) return Infinity; if (c.maxV > 0 && allVillages().length < c.maxV) return 0; return Math.max(0, c.etaH - (Date.now() - c.ts) / 3600000); }   // v22.68: kaimų < maksimumo – galima dabar

  // ---- Įsikūrėjai (kiekvienas kaimas atskirai; kiek kaimų gali įkurti – pagal Rezidencijos/Rūmų lygį) ----
  const stGet = () => { try { return JSON.parse(vget('settlers', '') || '{}'); } catch (e) { return {}; } };
  const stSet = o => vset('settlers', JSON.stringify(o));
  // perkelti seną (bendrą) įrašą į pirmą kaimą, kad skaičius neprapultų
  if (!vget('settlers', '') && ROLE === 'RESOURCE_START') { const old = jget('settlers', null); if (old) stSet(old); }
  function expSlots(lv) {                                             // plėtros vietos: Rezidencija 10/20, Rūmai 10/15/20
    const r = lv[25] || 0, p = lv[26] || 0;
    return Math.max(r >= 20 ? 2 : r >= 10 ? 1 : 0, p >= 20 ? 3 : p >= 15 ? 2 : p >= 10 ? 1 : 0);
  }
  function settlerSlotFree(lv) { return expSlots(lv) > (vget('expUsed', 0) || 0); }
  function settlerSaving() {
    if (expProdHold()) return true;                                        // v22.50: auto plėtra – šis kaimas ruošia įkūrėjus
    const lv = vget('blv', {}) || {};
    if (!SETTLERS || !settlerSlotFree(lv)) return false;
    const st = stGet();
    return (st.have || 0) < 3 && cpEtaH() <= SETTLER_SAVE_H;
  }
  function settlerChore() {
    const lv = vget('blv', {}) || {};
    const sg = (lv[25] || 0) >= 10 ? 25 : (lv[26] || 0) >= 10 ? 26 : 0;          // Rezidencija arba Rūmai
    const expP = expProdHold();                                            // v22.50: auto plėtros gamintojas
    if ((!SETTLERS && !expP) || !sg || Date.now() < (vget('settlerNext', 0) || 0)) return false;
    const st = stGet();
    const nV = allVillages().length || 1;
    // įkurtas naujas kaimas: jei šis kaimas turėjo 3 įsikūrėjus – jie sunaudoti, užimta viena plėtros vieta
    // v23.22: kaimų padaugėjo – NEspėjam, kad tai šio kaimo įkūrėjai (gyvai: kaimą įkūrei pats, o skriptas nunulino kito kaimo skaičių). Tikrasis kiekis – iš
    // treniravimo puslapio; visų kaimų plėtros vietos perskaitomos iš naujo (viena jų ką tik užimta)
    if (nV > (vget('villagesN', nV) || nV)) { for (const v of allVillages()) GM_setValue('expFreeTs@' + v, 0); }
    vset('villagesN', nV);
    if (!expP && !settlerSlotFree(lv)) return false;                   // šio kaimo plėtros vietos panaudotos (auto plėtrai vietos tikrinamos „Plėtra“ skiltyje)
    if ((st.have || 0) >= 3) return false;
    if (st.cost) {
      const have = [1, 2, 3, 4].map(i => num(document.getElementById('l' + i)));
      if (have.some((h, i) => h < st.cost[i])) return false;           // dar neužtenka – taupom
    }
    vset('settlerNext', Date.now() + rand(4, 8) * 60000);
    jset('trainPlan', { unit: 't10', label: 'įsikūrėjas', exact: 1 });
    startChore('train', `/build.php?gid=${sg}&s=1`);
    return true;
  }

  // ---- Vietų naujam kaimui paieška ----
  function siteChore() {
    const lv = vget('blv', {}) || {};
    if (!SETTLERS || (lv[25] || 0) < 1 || Date.now() < (GM_getValue('siteNext', 0) || 0)) return false;
    const v = villageXY(); if (!v) return false;
    GM_setValue('siteNext', Date.now() + rand(...SITE_SCAN_EVERY) * 60000);
    startChore('siteScan', `/karte.php?x=${v.x}&y=${v.y}`);
    return true;
  }
  async function onSiteScan() {
    GM_setValue('chore', '');
    await sleep(rand(3000, 6000));
    const v = villageXY() || vget('xy', null);
    if (!v) return finishChore();
    const strip = t => String(t || '').replace(/&#x[0-9a-f]+;/gi, '').replace(/<[^>]+>/g, ' ').replace(/[‎‏‪-‮]/g, '');
    let valleys = [], oases = [];
    try {
      const sw = await sweepStep('site', `${v.x}|${v.y}`, () => spiralWins(v.x, v.y, 2, 2, 11, 9), (pos, a) => {
        a.valleys = a.valleys || []; a.oases = a.oases || []; a.seen = a.seen || {};
        for (const t of (pos.tiles || [])) {
          const k = t.position.x + '|' + t.position.y; if (a.seen[k]) continue; a.seen[k] = 1;
          const f = (String(t.title || '').match(/\{k\.vt\}\s*\{k\.f(\d+)\}/) || [])[1];
          if (f) { a.valleys.push({ x: t.position.x, y: t.position.y, f: +f }); continue; }
          if (/\{k\.fo\}/.test(t.title || '')) {
            const tx = strip(t.text); let crop = 0;
            for (const m of tx.matchAll(/\{a\.r(\d)\}\s*(\d+)/g)) if (m[1] === '4') crop += +m[2];
            if (crop) a.oases.push({ x: t.position.x, y: t.position.y, crop });
          }
        }
      });
      if (!sw.done) {                                                    // dalis langų peržiūrėta – tęsim po kelių minučių
        GM_setValue('siteNext', Date.now() + rand(...SWEEP_GAP) * 60000);
        log(`Vietų paieška: peržiūrėta ${sw.total - sw.left}/${sw.total} langų`);
        return finishChore();
      }
      valleys = sw.acc.valleys || []; oases = sw.acc.oases || [];
    } catch (e) { log('Vietų paieškos klaida:', e && e.message); GM_setValue('siteNext', Date.now() + rand(...SWEEP_GAP) * 60000); return finishChore(); }
    const type = { 6: '15c', 1: '9c', 7: '7c', 8: '7c', 9: '7c' };
    const weight = { 6: 3, 1: 2, 7: 1, 8: 1, 9: 1 };
    const sites = valleys.filter(s => type[s.f]).map(s => {
      const near = oases.filter(o => Math.abs(o.x - s.x) <= 3 && Math.abs(o.y - s.y) <= 3).map(o => o.crop).sort((a, b) => b - a).slice(0, 3);
      const bonus = near.reduce((a, b) => a + b, 0);
      const dist = Math.hypot(s.x - v.x, s.y - v.y);
      return { x: s.x, y: s.y, type: type[s.f], bonus, dist, score: weight[s.f] * 100 + bonus - dist * 2 };
    }).sort((a, b) => b.score - a.score).slice(0, 20);
    jset('sites', { ts: Date.now(), list: sites });
    log(`Vietų paieška: slėnių ${valleys.length}, tinkamų ${sites.length}`);
    setStatus(`rasta vietų naujam kaimui: ${sites.length} (mygtukas „Vietos“)`);
    finishChore();
  }
  function showSites() {
    const old = document.getElementById('abSites'); if (old) { old.remove(); return; }
    const d = jget('sites', { list: [] });
    const box = document.createElement('div');
    box.id = 'abSites';
    box.style.cssText = 'position:fixed;top:60px;left:50%;transform:translateX(-50%);z-index:100000;background:#fffaf0;color:#222;border:2px solid #357;border-radius:8px;padding:10px;max-height:75vh;overflow:auto;font:12px sans-serif;box-shadow:0 4px 20px rgba(0,0,0,.4);min-width:460px';
    const cp = jget('cpInfo', null), st = stGet();
    box.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px"><b>Vietos naujam kaimui</b><button id="abSitesX" style="border:0;background:#357;color:#fff;border-radius:4px;padding:2px 8px;cursor:pointer">✕</button></div>
      <div style="color:#555;margin-bottom:6px">Kultūros taškai: ${cp ? `trūksta ${cp.need} (~${Math.round(cpEtaH())} val.)` : 'dar nežinoma'} · Įsikūrėjų: ${st.have}/3 · Grūdų oazių premija – iš laisvų oazių per ≤3 laukelius (užimtų nematyti).</div>
      <table style="border-collapse:collapse;width:100%"><tr style="background:#dde6f0"><th style="text-align:left;padding:3px">Tipas</th><th>Koord.</th><th>Atst.</th><th>Grūdų oazės</th></tr>
      ${(d.list || []).map(r => `<tr style="border-top:1px solid #dde"><td style="padding:3px;font-weight:bold">${r.type}</td><td style="text-align:center"><a href="/karte.php?x=${r.x}&y=${r.y}">${r.x}|${r.y}</a></td><td style="text-align:right">${r.dist.toFixed(1)}</td><td style="text-align:right">+${r.bonus}%</td></tr>`).join('')}
      </table><div style="color:#555;margin-top:6px">Paspaudus koordinates atsidaro žemėlapis – ten „Found new village“ (įkurti) spaudi pats.</div>`;
    document.body.appendChild(box);
    document.getElementById('abSitesX').onclick = () => box.remove();
  }

  // ===== v22.50: AUTOMATINĖ PLĖTRA (naujų kaimų kūrimas aplink pasirinktą centrą) =====
  // Eiga (viena gyvenvietė vienu metu): WAIT (laukiam kultūros taškų) → PREP (kaimas-gamintojas su laisva plėtros vieta treniruoja 3 įkūrėjus;
  // tik jame stabdomi kariai/siuntimas į HAMMER) → SEND (vieta prie centro: laisvas slėnis, patikrinamas prieš pat siuntimą) → ENROUTE (laukiam, kol
  // kaimas atsiras; nepavyko – vieta pažymima ir renkamės kitą). Jungiklis „Auto kaimų įkūrimas“ meniu; išjungus – viskas sustoja, niekas netaupoma.
  // APSAUGOS: įkūrėjai ruošiami tik kai kultūros taškų pakaks per EXP_PREP_H val.; gamintojas, kuris negali treniruoti įkūrėjų (vietos užimtos) –
  // pažymimas ir imamas kitas; nerasta vieta spindulyje – spindulys didinamas iki EXP_R_MAX; kiekviena fazė turi laiko ribą (EXP_PHASE_MAX_H) –
  // viršijus grįžtama į WAIT su įrašu žurnale (niekas neužstringa „amžinai taupant“).
  const EXP_PREP_H = 8, EXP_R_MAX = 15, EXP_PHASE_MAX_H = { prep: 36, send: 12, enroute: 24 };
  const EXP_DEF = { on: false, center: 'HAMMER', x: null, y: null, radius: 8, pref: 'artimiausia' };
  const expCfg = () => ({ ...EXP_DEF, ...(jget('expCfg', {}) || {}) });
  const expOn = () => !!expCfg().on;
  const expSt = () => jget('expSt', null) || { phase: 'wait', ts: Date.now(), bad: {} };
  const expSet = o => jset('expSt', { ...o, ts: o.phase !== expSt().phase ? Date.now() : (o.ts || Date.now()) });
  const RE_SETTLER = /(?:Kolonist\S*|Įsikūrėj\S*|Settler\S*)/;
  function expCenter() {
    const c = expCfg(), vl = ownVillageList();
    if (c.center === 'XY' && isFinite(+c.x) && isFinite(+c.y) && c.x !== null && c.y !== null && c.x !== '' && c.y !== '') return { x: +c.x, y: +c.y, name: `${c.x}|${c.y}` };
    const did = c.center === 'HAMMER' ? ((hammerList()[0] || {}).did) : c.center;   // v22.74: pagrindinis HAMMER
    const v = vl.find(x => x.did === did) || vl.find(x => roleOf(x.did) === 'HAMMER') || vl[0];
    return v && v.x !== null ? { x: v.x, y: v.y, name: v.name } : null;
  }
  const vgetOf = (did, k, d) => { const v = GM_getValue(k + '@' + did, undefined); return v === undefined ? d : v; };
  // v22.63: KAS RUOŠIA KOLONISTUS – NAUJAUSIAS kaimas (pagal įkūrimo laiką). Jei jo Rezidencija / Rūmai < 10 – skriptas užsako juos kelti iki 10 (užsakymas,
  // pirmumas prieš planą) ir laukia; jei ≥ 10, bet plėtros vietos panaudotos – eina per kitus kaimus nuo naujesnio senesnio link (pirmas su laisva vieta).
  const EXP_RES_LEAD_H = 36;                                             // Rezidencijos kėlimas užsakomas, kai kultūros taškų pakaks per tiek val.
  function expByAge() {
    const born = jget('vBorn', {}) || {}, vs = allVillages(), vl = ownVillageList();
    return vs.map((d, i) => ({ d, i, t: +born[d] || 0 })).sort((a, b) => (b.t - a.t) || (b.i - a.i)).map(o => vl.find(v => v.did === o.d)).filter(Boolean);
  }
  function expPick() {                                                   // { prod } | { resFor } | { wait } | { none }
    const bad = expSt().prodBad || {}, now = Date.now(), list = expByAge(); if (!list.length) return { none: true };
    const lvOf = d => vgetOf(d, 'blv', {}) || {}, ok = v => !((bad[v.did] || 0) > now);
    const N = list[0];
    if (ok(N)) {
      if (expSlots(lvOf(N.did)) === 0) return { resFor: N };              // Rezidencija / Rūmai < 10 – kelti
      if (!vgetOf(N.did, 'expFreeTs', 0)) return { wait: `tikrinu „${N.name}“ plėtros vietas`, go: N };
      if ((vgetOf(N.did, 'expFree', 0) || 0) > 0) return { prod: N };
    }
    for (const v of list.slice(1)) { if (!ok(v)) continue; if (expSlots(lvOf(v.did)) > 0 && (vgetOf(v.did, 'expFree', 0) || 0) > 0) return { prod: v }; }
    return { none: true };
  }
  const expProducers = () => { const p = expPick(); return p.prod ? [p.prod] : []; };
  // v22.69: kolonistus siųsti galima tik turint Susibūrimo vietą (gyvai 04.12: M turėjo 3 kolonistus, bet „Įkurti naują gyvenvietę“ neaktyvu – „Pastatyti susibūrimo vietą“)
  function expRallyOrder(did, why) {
    const v = ownVillageList().find(x => x.did === String(did)); if (!v) return false;
    if (((vgetOf(v.did, 'blv', {}) || {})[16] || 0) >= 1) return false;
    const o = jget('orders', {}) || {}, l = o[v.did] || [];
    if (l.some(x => x.gid === 16)) return false;
    l.unshift({ id: 'expr' + Date.now().toString(36), type: 'new', slot: 39, gid: 16, cat: BCAT[16] || 2, to: 1 }); o[v.did] = l; jset('orders', o);
    log(`Auto kaimų įkūrimas: „${v.name}“ neturi Susibūrimo vietos – užsakau ją pastatyti (be jos kolonistų išsiųsti negalima)${why ? ' – ' + why : ''}`);
    return true;
  }
  function expResOrder(v) {                                              // užsakymas: Rezidencija (arba esami Rūmai) → 10 naujausiame kaime
    const o = jget('orders', {}) || {}, l = o[v.did] || [];
    if (l.some(x => (x.gid === 25 || x.gid === 26) && x.type !== 'demo')) return false;
    const bl = vgetOf(v.did, 'bldList', []) || [];
    const ex = bl.find(b => b.gid === 26) || bl.find(b => b.gid === 25);
    let ord;
    if (ex) { if ((ex.lvl || 0) >= 10) return false; ord = { type: 'up', slot: +ex.slot, gid: ex.gid, to: 10 }; }
    else { const fr = bl.find(b => !b.gid && +b.slot <= 38 && +b.slot !== 39 && +b.slot !== 40); if (!fr) { expLog('nores' + v.did, `„${v.name}“ – nėra laisvos vietos Rezidencijai`, 360); return false; } ord = { type: 'new', slot: +fr.slot, gid: 25, cat: BCAT[25] || 1, to: 10 }; }
    l.push({ id: 'exp' + Date.now().toString(36), ...ord }); o[v.did] = l; jset('orders', o);
    log(`Auto kaimų įkūrimas: kitą kaimą kurs naujausias „${v.name}“ – užsakau ${ex ? 'kelti ' + (ex.gid === 26 ? 'Rūmus' : 'Rezidenciją') : 'pastatyti Rezidenciją'} iki 10 lygio`);
    return true;
  }
  const expLog = (k, msg, everyMin = 120) => { const t = jget('expLogT', {}) || {}; if (Date.now() - (t[k] || 0) > everyMin * 60000) { t[k] = Date.now(); jset('expLogT', t); log('Auto kaimų įkūrimas: ' + msg); } };
  // Plėtros vietos: tikrasis užimtumas skaitomas žaidimo skiltyje „Plėtra“ (s=4): „Plėtros vieta N“ + „Gyvenvietė:“ = užimta,
  // + „Būtinos sąlygos“ = dar neatrakinta, kitaip – laisva. (Mūsų skaičiavimas nepatikimas: vietas užima ir vėliau prarasti/užkariauti kaimai.)
  function expSlotChore() {
    const lv = vget('blv', {}) || {}, g = (lv[26] || 0) >= 10 ? 26 : (lv[25] || 0) >= 10 ? 25 : 0;
    if (!g || Date.now() - (vget('expFreeTs', 0) || 0) < 24 * 3600000 || Date.now() < (vget('expFreeNext', 0) || 0)) return false;
    vset('expFreeNext', Date.now() + rand(30, 60) * 60000);
    startChore('expSlots', `/build.php?gid=${g}&s=4`); return true;
  }
  async function onExpSlots() {
    GM_setValue('chore', ''); await sleep(rand(2000, 4000));
    const b = document.getElementById('build'); if (!b) return finishChore();
    const t = clean(b.textContent).replace(/\s+/g, ' ');
    const parts = t.split(/Plėtros vieta\s*\d|Expansion slot\s*\d/i).slice(1);
    if (parts.length) {
      const free = parts.filter(x => !/Gyvenvietė:|Village:/i.test(x.slice(0, 120)) && !/Būtinos sąlygos|Prerequisites/i.test(x.slice(0, 60))).length;
      vset('expFree', free); vset('expFreeTs', Date.now());
      log(`Auto kaimų įkūrimas: šiame kaime plėtros vietų ${parts.length}, laisvų ${free}`);
    }
    finishChore();
  }
  // būsenos žingsnis (kviečiamas kiekviename cikle, bet kuriame kaime); grąžina true, jei pradėtas darbas
  function expChore() {
    if (!expOn()) return false;
    if (expSt().phase === 'wait' && cpEtaH() <= EXP_PREP_H + 24 && expSlotChore()) return true;
    let s = expSt(); const now = Date.now();
    const lim = EXP_PHASE_MAX_H[s.phase];
    const prepReady = s.phase === 'prep' && s.prod && ((JSON.parse(GM_getValue('settlers@' + s.prod, '') || '{}').have || 0) >= 3) && cpEtaH() > 0.05;   // įkūrėjai paruošti, laukiam tik kultūros taškų – tai ne užstrigimas
    if (prepReady) { s = { ...s, ts: now }; jset('expSt', s); }
    if (lim && now - (s.ts || now) > lim * 3600000) {                       // apsauga nuo užstrigimo fazėje
      log(`Auto kaimų įkūrimas: fazė „${s.phase}“ užtruko > ${lim} val. – grįžtu į laukimą` + (s.prod ? ` (gamintojas ${s.prod} – 12 val. nenaudosiu)` : ''));
      const pb = s.prodBad || {}; if (s.prod) pb[s.prod] = now + 12 * 3600000;
      expSet({ phase: 'wait', bad: s.bad || {}, prodBad: pb }); return false;
    }
    if (s.phase === 'enroute') {
      const n = allVillages().length;
      if (n > (s.nV || n)) {                                              // naujas kaimas atsirado
        const used = (vgetOf(s.prod, 'expUsed', 0) || 0) + 1; GM_setValue('expUsed@' + s.prod, used);
        GM_setValue('settlers@' + s.prod, JSON.stringify({ have: 0 })); GM_setValue('villagesN@' + s.prod, n); GM_setValue('expFreeTs@' + s.prod, 0);   // settlerChore nebeperskaičiuos
        jset('cpInfo', null); GM_setValue('cpNextG', 0);                   // kitam kaimui reikia daugiau kultūros taškų – perskaityti iš naujo
        log(`Auto kaimų įkūrimas: ✔ įkurtas naujas kaimas ${s.site.x}|${s.site.y} (iš ${s.prodName || s.prod}); kaimų dabar ${n}`);
        expSet({ phase: 'wait', bad: s.bad || {}, prodBad: s.prodBad || {} }); return false;
      }
      if (now > (s.arrive || 0) + 2 * 3600000) {                          // neįkurta (vieta užimta / įkūrėjai grįžo)
        const bad = s.bad || {}; bad[s.site.x + '|' + s.site.y] = now + 7 * 24 * 3600000;
        log(`Auto kaimų įkūrimas: vieta ${s.site.x}|${s.site.y} neįkurta (užimta?) – renkuosi kitą`);
        expSet({ ...s, phase: 'prep', site: null, bad });
      }
      return false;
    }
    if (s.phase === 'wait') {
      const eta = cpEtaH();
      if (!isFinite(eta)) return false;                                   // kultūros taškai dar nežinomi – juos atneš cpChore
      const pk = expPick();
      if (pk.resFor && eta <= EXP_RES_LEAD_H) { expResOrder(pk.resFor); expLog('res', `laukiu, kol „${pk.resFor.name}“ Rezidencija pasieks 10 lygį`, 120); return false; }
      if (eta > EXP_PREP_H) { expLog('cp', `kultūros taškų pakaks po ~${Math.round(eta)} val. – įkūrėjus pradėsiu ruošti likus ${EXP_PREP_H} val.`, 360); return false; }
      if (pk.resFor) return false;
      if (pk.wait) { expLog('wslot', pk.wait, 120); if (DID !== pk.go.did && now - (GM_getValue('expGoTs', 0) || 0) > 30 * 60000) { GM_setValue('expGoTs', now); later(rand(3, 10), () => navTo(`/dorf1.php?newdid=${pk.go.did}`)); return true; } return false; }
      const pr = expProducers();
      if (!pr.length) { if (ownVillageList().some(v => !(vgetOf(v.did, 'expFreeTs', 0)) && expSlots(vgetOf(v.did, 'blv', {}) || {}) > 0)) return false;   // dar ne visi kaimai patikrinti
        expLog('noprod', 'nėra kaimo su laisva plėtros vieta (reikia Rezidencijos arba Rūmų 10 lygio, kurių vietos dar nepanaudotos)', 360); return false; }
      GM_setValue('settlers@' + pr[0].did, JSON.stringify({ ...(JSON.parse(GM_getValue('settlers@' + pr[0].did, '') || '{}')), have: 0 }));   // senas skaičius gali būti pasenęs – tikrasis bus perskaitytas treniravimo puslapyje
      GM_setValue('settlerNext@' + pr[0].did, 0);
      expRallyOrder(pr[0].did);
      expSet({ ...s, phase: 'prep', prod: pr[0].did, prodName: pr[0].name, site: null });
      log(`Auto kaimų įkūrimas: kultūros taškų pakaks per ~${Math.max(0, Math.round(eta))} val. – įkūrėjus ruošia „${pr[0].name}“ (${pr[0].did === (expByAge()[0] || {}).did ? 'naujausias kaimas' : 'naujausio vietos panaudotos – kitas naujausias su laisva vieta'})`);
      return false;
    }
    if ((s.phase === 'prep' || s.phase === 'send') && s.prod) expRallyOrder(s.prod);
    if (DID !== s.prod) {                                                 // toliau – tik gamintojo kaime; reikia ten darbo – nueinam (ne dažniau kaip kas 30 min.)
      const need = s.phase === 'send' || (s.phase === 'prep' && (JSON.parse(GM_getValue('settlers@' + s.prod, '') || '{}').have || 0) < 3);
      if (need && now - (GM_getValue('expGoTs', 0) || 0) > 30 * 60000 && allVillages().includes(s.prod)) {
        GM_setValue('expGoTs', now); log(`Auto kaimų įkūrimas: einu į gamintoją ${s.prodName || s.prod}`);
        later(rand(3, 10), () => navTo(`/dorf1.php?newdid=${s.prod}`)); return true;
      }
      return false;
    }
    if (!document.querySelector('#troops')) return false;                // įkūrėjų skaičius matomas tik kaimo apžvalgoje
    const home = homeTroops(RE_SETTLER);
    if (s.phase === 'prep') {
      if (home >= 3 && cpEtaH() <= 0.05) { expSet({ ...s, phase: 'send', site: null }); s = expSt(); }
      else return false;                                                  // treniravimas – settlerChore (kol < 3); laukiam taškų
    }
    if (s.phase === 'send') {
      if (home < 3) { expSet({ ...s, phase: 'prep' }); return false; }
      if (!s.site) {                                                      // vietos paieška aplink centrą
        if (now < (GM_getValue('expScanNext', 0) || 0)) return false;
        GM_setValue('expScanNext', now + rand(3, 6) * 60000);
        const c = expCenter(); if (!c) return false;
        startChore('expScan', `/karte.php?x=${c.x}&y=${c.y}`); return true;
      }
      if (now < (GM_getValue('expFoundNext', 0) || 0)) return false;
      GM_setValue('expFoundNext', now + rand(4, 8) * 60000);
      startChore('expFound', `/karte.php?x=${s.site.x}&y=${s.site.y}`); return true;
    }
    return false;
  }
  // v22.67: KOLONISTŲ RĖMIMAS – naujausias kaimas dažnai mažas (gyvai: M gamina ~2k/val., 3 kolonistai – ~57k). Kol jis ruošia kolonistus, kiti kaimai (ne HAMMER,
  // turintys pertekliaus) atsiunčia trūkstamą dalį (kolonistų kaina − jo atsargos − pakeliui), po vieną siuntimą kas ~20–30 min.
  const SETTLER_COST = [4600, 4200, 5800, 4400];
  function expFeedChore() {
    if (!expOn() || ROLE === 'HAMMER' || mktNoSend()) return false;
    const s = expSt(); if (s.phase !== 'prep' || !s.prod || s.prod === String(DID) || Date.now() < (GM_getValue('expFeedNext', 0) || 0)) return false;
    const have = (JSON.parse(GM_getValue('settlers@' + s.prod, '') || '{}').have || 0); if (have >= 3) return false;
    const room = destRoom(s.prod, 0.95, 90); if (!room) return false;   // jo sandėlio duomenys seni
    const ps = ((jget('villStock', {}) || {})[s.prod] || {}).have || [0, 0, 0, 0];
    const need = [0, 1, 2, 3].map(k => Math.max(0, Math.min(room[k], (3 - have) * SETTLER_COST[k] - (ps[k] || 0))));
    if (need[0] + need[1] + need[2] + need[3] < SUPPLY_MIN) return false;
    const st = stockInfo(); if (!st.cw) return false;
    const send = [0, 1, 2, 3].map(k => Math.max(0, Math.min(need[k], Math.floor(st.have[k] - 0.25 * (k < 3 ? st.cw : st.cg)))));
    if (send[0] + send[1] + send[2] + send[3] < SUPPLY_MIN) return false;
    const t = ownVillageList().find(v => v.did === s.prod); if (!t) return false;
    GM_setValue('expFeedNext', Date.now() + rand(20, 30) * 60000);
    log(`Auto kaimų įkūrimas: kolonistams „${t.name}“ siunčiu ${send.join('/')}`);
    jset('supplyPlan', { did: t.did, x: t.x, y: t.y, send: send.slice(0, 3), crop: send[3], route: true });
    startChore('supply', '/build.php?gid=17&t=5');
    return true;
  }
  const expProdHold = () => { if (!expOn()) return false; const s = expSt(); return s.phase === 'prep' && s.prod === DID && (stGet().have || 0) < 3; };   // have = namie + eilėje (iš treniravimo puslapio)   // gamintojas taupo įkūrėjams
  async function onExpScan() {
    GM_setValue('chore', ''); await sleep(rand(2500, 5000));
    const s = expSt(), c = expCenter(), cfg = expCfg(); if (!c || s.phase !== 'send') return finishChore();
    let tiles = [];
    try { const r = await gameFetch('/api/v1/map/position', 'POST', { data: { x: c.x, y: c.y, zoomLevel: 3, ignorePositions: [] } }); tiles = ((await r.json()) || {}).tiles || []; } catch (e) { log('Auto kaimų įkūrimas: žemėlapio klaida', e && e.message); return finishChore(); }
    const FT = { 1: '3-3-3-9', 2: '3-4-5-6', 3: '4-4-4-6', 4: '4-5-3-6', 5: '5-3-4-6', 6: '1-1-1-15', 7: '4-4-3-7', 8: '3-4-4-7', 9: '4-3-4-7', 10: '3-5-4-6', 11: '4-3-5-6', 12: '5-4-3-6' };
    const crop = f => +(FT[f] || '0-0-0-6').split('-')[3];
    const bad = s.bad || {}, R0 = Math.max(1, Math.min(EXP_R_MAX, +cfg.radius || 8));
    const vals = tiles.map(t => ({ x: t.position.x, y: t.position.y, f: +((String(t.title || '').match(/\{k\.vt\}\s*\{k\.f(\d+)\}/) || [])[1] || 0) })).filter(v => v.f && !((bad[v.x + '|' + v.y] || 0) > Date.now()));
    let pick = null, R = R0;
    for (; R <= EXP_R_MAX && !pick; R += 3) {
      const cand = vals.map(v => ({ ...v, d: Math.hypot(v.x - c.x, v.y - c.y) })).filter(v => v.d <= R && v.d > 0);
      cand.sort((a, b) => cfg.pref === 'grudai' ? (crop(b.f) - crop(a.f)) || (a.d - b.d) : (a.d - b.d) || (crop(b.f) - crop(a.f)));
      pick = cand[0] || null;
    }
    if (!pick) { expLog('nosite', `laisvų slėnių aplink ${c.name} (iki ${EXP_R_MAX} lauk.) nerasta`, 180); GM_setValue('expScanNext', Date.now() + 60 * 60000); return finishChore(); }
    if (R - 3 > R0) log(`Auto kaimų įkūrimas: spindulyje ${R0} vietų nebuvo – rasta ${pick.x}|${pick.y} (iki ${R - 3} lauk.)`);
    expSet({ ...s, site: { x: pick.x, y: pick.y, type: FT[pick.f] || '?', d: +pick.d.toFixed(1) } });
    log(`Auto kaimų įkūrimas: vieta ${pick.x}|${pick.y} (${FT[pick.f] || '?'}, ${pick.d.toFixed(1)} lauk. nuo ${c.name})`);
    GM_setValue('expFoundNext', 0);
    finishChore();
  }
  async function onExpFound() {                                          // žemėlapyje: langelio informacija (kaip spaudžiant langelį) → „Įkurti naują gyvenvietę“
    GM_setValue('chore', ''); await sleep(rand(2500, 5000));
    const s = expSt(); if (s.phase !== 'send' || !s.site) return finishChore();
    let html = '';
    try { const r = await gameFetch('/api/v1/map/tile-details', 'POST', { x: s.site.x, y: s.site.y }); html = ((await r.json()) || {}).html || ''; } catch (e) { return finishChore(); }
    const d = new DOMParser().parseFromString(html, 'text/html'), txt = clean(d.body.textContent || '');
    const markBad = why => { const bad = s.bad || {}; bad[s.site.x + '|' + s.site.y] = Date.now() + 7 * 24 * 3600000; log(`Auto kaimų įkūrimas: vieta ${s.site.x}|${s.site.y} netinka (${why}) – ieškosiu kitos`); expSet({ ...s, site: null, bad }); GM_setValue('expScanNext', 0); };
    if (!/Apleistas slėnis|Abandoned valley|Verlassenes Tal/i.test(txt)) { markBad('jau užimta'); return finishChore(); }
    const a = [...d.querySelectorAll('a')].find(x => /Įkurti naują gyvenvietę|Found new village|Neues Dorf gründen/i.test(x.textContent) && x.getAttribute('href'));
    if (!a) {
      const dis = [...d.querySelectorAll('[title]')].find(x => /Įkurti naują gyvenvietę|Found new village/i.test(x.textContent)) || [...d.querySelectorAll('*')].find(x => /Įkurti naują gyvenvietę|Found new village/i.test(x.textContent) && x.children.length === 0);
      const why = dis ? dis.getAttribute('title') || 'be paaiškinimo' : 'nerasta';
      log(`Auto kaimų įkūrimas: „Įkurti naują gyvenvietę“ neaktyvu (${why})`);
      if (/susibūrimo|rally/i.test(why)) { vset('blv', { ...(vget('blv', {}) || {}), 16: 0 }); expRallyOrder(DID, why); GM_setValue('expFoundNext', Date.now() + 10 * 60000); }
      return finishChore();
    }
    GM_setValue('chore', 'expSend'); GM_setValue('choreTs', Date.now()); GM_setValue('navTs', Date.now());
    later(rand(2, 5), () => navTo(a.getAttribute('href')));
  }
  async function onExpSend() {                                           // susibūrimo vietos forma: 3 įkūrėjai → siųsti → patvirtinti
    const s = expSt();
    if (chorePending('expConfirm')) {
      GM_setValue('chore', ''); await sleep(rand(2000, 4000));
      const vis = [...document.querySelectorAll('form button, button')].filter(b => b.offsetParent && !b.disabled);
      let btn = vis.find(b => /^\s*(confirm|bestätigen|patvirtinti)\s*$/i.test(b.textContent));
      if (!btn) { const cand = vis.filter(b => /green/.test(b.className) && !/edit|wave|back|cancel|atgal|zurück|bearbeiten|redaguoti|keisti|taisyti|bang|builder/i.test(b.textContent)); if (cand.length === 1) btn = cand[0]; }
      if (!btn) { log('Auto kaimų įkūrimas: patvirtinimo mygtuko nėra – bandysiu vėliau. Mygtukai: ' + vis.map(b => clean(b.textContent).trim()).join(' ; ')); return finishChore(); }
      const dur = (clean((document.querySelector('.in, #in, .arrivalTime, .duration') || {}).textContent || '').match(/(\d+):(\d\d):(\d\d)/) || []);
      const sec = dur.length ? (+dur[1] * 3600 + +dur[2] * 60 + +dur[3]) : (s.site ? s.site.d / (5 * TROOP_SPEED) * 3600 : 3 * 3600);
      expSet({ ...s, phase: 'enroute', arrive: Date.now() + sec * 1000, nV: allVillages().length });
      log(`Auto kaimų įkūrimas: 3 įkūrėjai išsiųsti į ${s.site.x}|${s.site.y} (atvyks po ${Math.round(sec / 60)} min.)`);
      GM_setValue('chore', 'raidDone'); GM_setValue('choreTs', Date.now()); GM_setValue('navTs', Date.now());
      hClick(btn);                                                         // jei siuntimas vis dėlto nepavyko – „enroute“ laiko riba grąžins į paruošimą (įkūrėjai namie → siunčiama vėl, nauji netreniruojami)
      return;
    }
    GM_setValue('chore', ''); await sleep(rand(2000, 4000));
    if (s.phase !== 'send' || !s.site) return finishChore();
    const inp = document.querySelector('input[name="troop[t10]"]');
    if (inp && !inp.disabled && (+inp.value || 0) < 3) { setInput(inp, '3'); await sleep(rand(400, 900)); }
    const ok = document.querySelector('form button[name=ok], form button[type=submit], button#btn_ok');
    if (!ok) { log('Auto kaimų įkūrimas: siuntimo forma nerasta – bandysiu vėliau'); return finishChore(); }
    GM_setValue('chore', 'expConfirm'); GM_setValue('choreTs', Date.now()); GM_setValue('navTs', Date.now());
    hClick(ok);
  }
  function showNoAttack() {                                              // v22.77
    const old = document.getElementById('abNoAtt'); if (old) { old.remove(); return; }
    const box = document.createElement('div'); box.id = 'abNoAtt';
    box.style.cssText = 'position:fixed;top:60px;left:50%;transform:translateX(-50%);z-index:100000;background:#fffaf0;color:#222;border:2px solid #7a3;border-radius:8px;padding:10px;font:12px sans-serif;box-shadow:0 4px 20px rgba(0,0,0,.4);width:420px;max-width:94vw';
    const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const auto = [GM_getValue('myAlly', '') && `savo aljansas ${GM_getValue('myAlly', '')}`, (jget('friendTags', []) || []).length && `sąjungos / paktai: ${(jget('friendTags', []) || []).join(', ')}`].filter(Boolean).join(' · ') || 'dar nenuskaityta';
    box.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px"><b>Nepulti / nežvalgyti / neplėšti</b><button id="abNoX" style="border:0;background:#7a3;color:#fff;border-radius:4px;padding:2px 8px;cursor:pointer">✕</button></div>
      <div style="margin:4px 0"><b>Aljansai</b> (žymės, po vieną eilutėje arba per kablelį; „ABC“ apima ir „ABC-2“, „ABC-A“…)<br><textarea id="abNoT" rows="4" style="width:100%;box-sizing:border-box">${esc((jget('noAttackTags', []) || []).join('\n'))}</textarea></div>
      <div style="margin:4px 0"><b>Žaidėjai</b> (vardai, po vieną eilutėje arba per kablelį; didžiosios / mažosios raidės nesvarbu)<br><textarea id="abNoP" rows="4" style="width:100%;box-sizing:border-box">${esc((jget('noAttackPlayers', []) || []).join('\n'))}</textarea></div>
      <div style="color:#555;margin:4px 0">Automatiškai saugomi (nereikia rašyti): ${esc(auto)}</div>
      <div style="text-align:right;margin-top:6px"><button id="abNoS" style="border:0;background:#7a3;color:#fff;border-radius:4px;padding:4px 12px;cursor:pointer;font-weight:bold">Išsaugoti</button></div>`;
    document.body.appendChild(box);
    const $ = id => document.getElementById(id);
    $('abNoX').onclick = () => box.remove();
    $('abNoS').onclick = () => {
      const split = v => [...new Set(String(v || '').split(/[\n,;]+/).map(x => x.trim()).filter(Boolean))];
      const tags = split($('abNoT').value), pl = split($('abNoP').value);
      jset('noAttackTags', tags); jset('noAttackPlayers', pl);
      log(`„Nepulti“ sąrašas: aljansai ${tags.join(', ') || '–'}; žaidėjai ${pl.join(', ') || '–'}`);
      const raids = jget('raids', {}); let n = 0;                          // jau suplanuotiems reidams – nedelsiant
      for (const f of Object.values(jget('farms', {}) || {})) if (isMyAlly(f)) { const k = f.x + '|' + f.y; if (raids[k] && !raids[k].noAtt) { raids[k].noAtt = Date.now(); n++; } }
      jset('raids', raids);
      setStatus(`„Nepulti“: aljansų ${tags.length}, žaidėjų ${pl.length}` + (n ? ` – ${n} taikinių nebeliečiama` : ''));
      box.remove();
    };
  }
  function showExpCfg() {
    const old = document.getElementById('abExp'); if (old) { old.remove(); return; }
    const c = expCfg(), s = expSt(), vl = ownVillageList(), cen = expCenter();
    const box = document.createElement('div'); box.id = 'abExp';
    box.style.cssText = 'position:fixed;top:60px;left:50%;transform:translateX(-50%);z-index:100000;background:#fffaf0;color:#222;border:2px solid #375;border-radius:8px;padding:10px;font:12px sans-serif;box-shadow:0 4px 20px rgba(0,0,0,.4);min-width:320px;max-width:94vw';
    const opt = (v, t, sel) => `<option value="${v}" ${sel ? 'selected' : ''}>${t}</option>`;
    const cp = jget('cpInfo', null);
    box.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px"><b>Auto kaimų įkūrimas</b><button id="abExpX" style="border:0;background:#375;color:#fff;border-radius:4px;padding:2px 8px;cursor:pointer">✕</button></div>
      <label style="display:block;margin:4px 0"><input type="checkbox" id="abExpOn" ${c.on ? 'checked' : ''}> <b>Įjungta</b> – skriptas pats ruoš kolonistus ir kurs naujus kaimus<br><span style="color:#666">Išjungus – nieko nedaro: kolonistai neruošiami, resursai jiems nelaikomi, Rezidencija nekeliama, kariai ir siuntimas į HAMMER nestabdomi</span></label>
      <div style="margin:4px 0">Centras: <select data-rmlive="1" id="abExpC">${opt('HAMMER', 'HAMMER kaimas', c.center === 'HAMMER')}${vl.map(v => opt(v.did, v.name + ' (' + v.x + '|' + v.y + ')', c.center === v.did)).join('')}${opt('XY', 'koordinatės…', c.center === 'XY')}</select>
        <span id="abExpXY" style="display:${c.center === 'XY' ? 'inline' : 'none'}"> x <input id="abExpCx" size="4" value="${c.x ?? ''}"> y <input id="abExpCy" size="4" value="${c.y ?? ''}"></span></div>
      <div style="margin:4px 0">Spindulys: <input id="abExpR" size="3" value="${c.radius}"> lauk. (nerasta – didinama iki ${EXP_R_MAX})</div>
      <div style="margin:4px 0">Vieta: <select id="abExpP">${opt('artimiausia', 'artimiausia centrui', c.pref !== 'grudai')}${opt('grudai', 'daugiausia grūdų laukų (9c/15c), tada artimiausia', c.pref === 'grudai')}</select></div>
      <div style="color:#555;margin-top:6px">Dabar: centras ${cen ? cen.name + ' (' + cen.x + '|' + cen.y + ')' : '?'} · fazė <b>${{ wait: 'laukiam kultūros taškų', prep: 'ruošiami įkūrėjai', send: 'siunčiama', enroute: 'įkūrėjai pakeliui' }[s.phase] || s.phase}</b>${s.prodName ? ' · gamintojas ' + s.prodName : ''}${s.site ? ' · vieta ' + s.site.x + '|' + s.site.y : ''} · kultūros taškai: ${cp ? `trūksta ${cp.need} (~${Math.max(0, Math.round(cpEtaH()))} val.)` : 'dar nežinoma'}</div>
      <div style="text-align:right;margin-top:8px"><button id="abExpSave" style="border:0;background:#375;color:#fff;border-radius:4px;padding:4px 12px;cursor:pointer;font-weight:bold">Išsaugoti</button></div>`;
    document.body.appendChild(box);
    const $ = id => document.getElementById(id);
    $('abExpX').onclick = () => box.remove();
    $('abExpC').onchange = () => { $('abExpXY').style.display = $('abExpC').value === 'XY' ? 'inline' : 'none'; };
    $('abExpSave').onclick = () => {
      const n = { on: $('abExpOn').checked, center: $('abExpC').value, x: $('abExpCx').value === '' ? null : +$('abExpCx').value, y: $('abExpCy').value === '' ? null : +$('abExpCy').value, radius: Math.max(1, Math.min(EXP_R_MAX, parseInt($('abExpR').value, 10) || 8)), pref: $('abExpP').value };
      if (n.center === 'XY' && (!isFinite(n.x) || !isFinite(n.y) || n.x === null || n.y === null)) { abAlert('Įrašyk koordinates x ir y'); return; }
      const was = expCfg();
      jset('expCfg', n);
      if (!n.on && was.on) { expSet({ phase: 'wait', bad: expSt().bad || {} }); log('Auto kaimų įkūrimas IŠJUNGTA'); }
      if (n.on && !was.on) { GM_setValue('cpNextG', 0); log(`Auto kaimų įkūrimas ĮJUNGTA: centras ${(expCenter() || {}).name}, spindulys ${n.radius}, vieta – ${n.pref}`); }
      if (n.center !== was.center || n.x !== was.x || n.y !== was.y) { const st = expSt(); if (st.site && st.phase === 'send') expSet({ ...st, site: null }); }
      box.remove(); setStatus('Auto kaimų įkūrimas: nustatymai išsaugoti');
    };
  }

  // ---- Plėšimai ----
  // Gynėjų gynyba prieš RAITELIUS pagal vieneto numerį (u1–u10 romėnai, 11–20 germanai, 21–30 galai, 31–40 gamta,
  // 41–50 natarai, 51–60 egiptiečiai, 61–70 hunai). Reikšmės patikrintos žaidimo enciklopedijoje; nežinomi vienetai – 70.
  const UNIT_DEF_CAV = {1:50,2:35,3:25,4:10,5:50,6:105,7:75,8:10,9:30,10:80,11:5,12:60,13:30,14:5,15:40,16:75,17:80,18:10,19:40,20:80,21:50,22:20,23:10,24:40,25:55,26:165,27:105,28:10,29:50,30:80,41:50,42:10,43:75,44:10,45:50,46:80,47:150,48:10,49:50,50:40,51:20,52:40,53:20,54:10,55:50,56:150,57:95,58:10,59:50,60:80,61:30,62:10,63:10,64:15,65:70,66:40,67:90,68:10,69:30,70:80};   // TIKSLIOS reikšmės iš žaidimo enciklopedijos (/api/v1/manual/troop/N)
  const UNIT_DEF_INF = {1:35,2:65,3:40,4:20,5:65,6:80,7:30,8:60,9:40,10:80,11:20,12:35,13:30,14:10,15:100,16:50,17:30,18:60,19:60,20:80,21:40,22:35,23:20,24:25,25:115,26:60,27:30,28:45,29:50,30:80,41:35,42:30,43:90,44:10,45:80,46:140,47:120,48:45,49:50,50:40,51:30,52:55,53:50,54:20,55:110,56:120,57:30,58:55,59:50,60:80,61:40,62:30,63:20,64:30,65:80,66:60,67:30,68:55,69:40,70:80};
  // Ataskaitos nuoroda sąraše: „?id=123|abc&s=1“ (NE „build.php?id=39…&reportId=“ – tai „pakartoti puolimą“)
  const isRepHref = x => /^\?id=|\/report\?id=|[?&]id=\d+(%7C|\|)/i.test(x || '') && !/build\.php/.test(x || '');
  // Ataskaitos puslapis – parsiunčiamas vieną kartą (gynėjai, resursai, grobis, koordinatės skaitomi iš to paties)
  let repCache = new Map();
  const repUrl = href => (href.startsWith('?') ? '/report' + href : href);
  async function repDoc(href, want = true) {                               // ataskaita – tik jei jau ATIDARYTA (navDoc); kitaip įrašoma į lankytinų eilę
    const u = repUrl(href);
    if (repCache.has(u)) return repCache.get(u);
    const d = navDoc(u, 7 * 24 * 60, want);
    if (d) repCache.set(u, d);
    return d;
  }
  const repWaiting = href => !navGet(repUrl(href), 7 * 24 * 60) && navPending(repUrl(href));   // dar neatidaryta, bet laukia eilėje – nežymėti „perskaityta“
  // Savų kaimų koordinatės (iš šoninio sąrašo)
  const ownXYs = () => [...document.querySelectorAll('#sidebarBoxVillageList .listEntry.village')].map(e => {
    const m = clean((e.querySelector('.coordinatesGrid, .coordinates') || {}).textContent || '').replace(/\u2212/g, '-').match(/(-?\d+)\s*\|\s*(-?\d+)/);
    return m ? { x: +m[1], y: +m[2] } : null;
  }).filter(Boolean);
  // Žaidėjų kaimų ataskaitų sąraše koordinačių NĖRA (tik pavadinimas) – imamos iš ataskaitos: 1-a „karte.php?d=“ nuoroda – puolėjas, 2-a – gynėjas
  async function reportCoords(href) {
    const d = await repDoc(href); if (!d) return null;
    const ds = [...d.querySelectorAll('a[href*="karte.php?d="]')].map(a => +((a.getAttribute('href').match(/d=(\d+)/) || [])[1] || 0)).filter(Boolean);
    if (ds.length < 2) return null;
    const att = dToXY(ds[0]), def = dToXY(ds[1]), own = ownXYs();
    return { att, def, mine: own.some(o => o.x === att.x && o.y === att.y), defOwn: own.some(o => o.x === def.x && o.y === def.y) };
  }
  // Iš ataskaitos (žvalgybos ar puolimo) paimti GYNĖJŲ vienetus: dalis po „Besiginantis/Defender“, ikonų klasės uNN ir pirmoji skaičių eilutė
  // Mūšio ataskaita: puolėjo išsiųsti ir žuvę (pagal tipą t1..t11), besiginančiųjų skaičius, grobis „nešta/talpa“
  // v21.70: ŽUVUSIŲ KARIŲ ŽURNALAS (rodomas lange „Kariai“ po lentele „Visi kariai“): iš perskaitytų MŪSŲ puolimų ataskaitų (oazės + žaidėjų kaimai) kaupiami žuvusieji, laikomi 72 val.
  const LOSS_KEEP_H = 72;
  function lossAdd(href, ts, bt, kind) {
    try {
      if (!bt || !bt.dead) return;
      const id = (String(href).match(/id=([^&]+)/) || [])[1]; if (!id) return;
      const d = bt.dead.slice(0, 11); if (!d.some(x => x > 0)) return;
      const L = jget('lossLog', []) || []; if (L.some(x => x.id === id)) return;
      L.push({ id, ts: ts || Date.now(), d, k: kind });
      const lim = Date.now() - LOSS_KEEP_H * 3600000;
      jset('lossLog', L.filter(x => x.ts > lim).slice(-400));
    } catch (e) {}
  }
  function lossHtml(names) {
    const lim = Date.now() - 24 * 3600000, L = (jget('lossLog', []) || []).filter(x => x.ts > lim);
    const price = i => (i === 4 ? EI_COST : i === 0 ? LEG_COST : (i === 5 ? 2170 : i === 10 ? 0 : 450));
    const per = Array.from({ length: 11 }, () => ({ o: 0, r: 0 }));
    for (const x of L) x.d.forEach((n, i) => { if (n && per[i]) per[i][x.k === 'o' ? 'o' : 'r'] += n; });
    const rows = per.map((p, i) => ({ i, p, n: p.o + p.r })).filter(r => r.n > 0);
    const head = '<div style="margin:8px 0 3px"><b>Žuvo per 24 val.</b> <span style="color:#555">(iš perskaitytų mūsų puolimų ataskaitų; nuo v21.70)</span></div>';
    if (!rows.length) return head + '<div style="color:#555;margin:3px 0">žuvusių nėra</div>';
    const nm = i => names['t' + (i + 1)] || (i === 10 ? 'Karžygys' : 't' + (i + 1));
    const tot = rows.reduce((a, r) => a + r.n, 0), cost = rows.reduce((a, r) => a + r.n * price(r.i), 0);
    return head + `<table style="border-collapse:collapse;width:100%"><tr style="background:#f5dddd"><th style="text-align:left;padding:3px">Karys</th><th>Oazėse</th><th>Žaidėjų kaimuose</th><th>Iš viso</th><th>~Kaina (res.)</th></tr>
      ${rows.map(r => `<tr style="border-top:1px solid #dcc"><td style="padding:3px">${nm(r.i)}</td><td style="text-align:center">${r.p.o}</td><td style="text-align:center">${r.p.r}</td><td style="text-align:center;font-weight:bold">${r.n}</td><td style="text-align:center">${(r.n * price(r.i)).toLocaleString('lt-LT')}</td></tr>`).join('')}
      <tr style="border-top:2px solid #a66;font-weight:bold"><td style="padding:3px">Viso žuvo</td><td></td><td></td><td style="text-align:center">${tot}</td><td style="text-align:center">${cost.toLocaleString('lt-LT')}</td></tr></table>`;
  }
  async function reportBattle(href) {
    try {
      const d = await repDoc(href); if (!d) return null;
      const tbs = [...d.querySelectorAll('table')].filter(t => t.querySelector('tbody.units td.unit'));
      const rowsOf = t => [...t.querySelectorAll('tbody.units tr')].filter(tr => tr.querySelector('td.unit')).map(tr => [...tr.querySelectorAll('td.unit')].map(td => parseInt(clean(td.textContent).replace(/\D/g, ''), 10) || 0));
      if (!tbs.length) return null;
      const a = rowsOf(tbs[0]), sent = a[0] || [], dead = a[1] || [];
      const defUnits = tbs[1] ? (rowsOf(tbs[1])[0] || []).reduce((x, y) => x + y, 0) : 0;
      let got = 0, cap = 0;
      const g = [...d.querySelectorAll('th')].find(e => /^(Grobis|Bounty)$/i.test(e.textContent.trim()));
      if (g) {
        const vals = [...g.closest('tr').querySelectorAll('.resourceWrapper .value')].map(e => parseInt(clean(e.textContent).replace(/\D/g, ''), 10) || 0);
        got = vals.slice(0, 4).reduce((x, y) => x + y, 0);
        const m = clean(g.closest('tr').textContent).match(/(\d[\d\s.,]*)\s*\/\s*(\d[\d\s.,]*)\s*$/); if (m) cap = parseInt(m[2].replace(/\D/g, ''), 10) || 0;
      }
      return { sent, dead, defUnits, got, cap };
    } catch (e) { return null; }
  }
  // Kaimo bazinė gynyba (siena + bazė) iš MŪSŲ reido be gynėjų: žuvo d iš n → x = f/(1−f), D = puolimas·x^(2/3); nežuvo nė vienas → D žemiau ribos
  const ATT_R = [40, 30, 70, 0, 120, 180, 60, 75, 0, 0];
  // ---- v21.64: MOKYMASIS IŠ ATASKAITŲ. Kiekvienam taikiniui kaupiami paskutiniai LEARN_KEEP reidų mėginiai; nuo LEARN_N (4) reidų sprendimai remiasi jų MEDIANA (vienas atsitiktinis reidas nebeiškraipo):
  //  • vds   – kaimo bazinės gynybos mėginiai (iš žuvusiųjų dalies) → vdef
  //  • rates – atsistatymo greičio mėginiai (grobis/val. tarp dviejų nepilnų maišų) → rate; didelė sklaida = taikinį plėšia ir kiti (cont) → būrys skaičiuojamas pagal apatinį kvartilį (rateLo)
  //  • hist  – [laikas, grobis, žuvusiųjų kaina, išsiųsta karių, 'ei'|'leg'] → tikras pelnas per kario valandą (taikinių eilei) ir suvestinė
  const LEARN_N = 4, LEARN_KEEP = 8, CONT_SPREAD = 0.4;
  const quant = (arr, q) => { const a = [...arr].sort((x, y) => x - y); if (!a.length) return null; const p = (a.length - 1) * q, i = Math.floor(p), fr = p - i; return a[i] + (a[Math.min(a.length - 1, i + 1)] - a[i]) * fr; };
  const UNIT_LOSS = i => i === 4 ? 1410 : i === 0 ? 400 : 450;             // žuvusio kario kaina (EI / legionierius / kiti)
  function learnRaid(st, b, ts) {                                         // vienas mūsų reidas į žurnalą
    let n = 0, lost = 0;
    for (let i = 0; i < 10; i++) { n += b.sent[i] || 0; lost += (b.dead[i] || 0) * UNIT_LOSS(i); }
    if (!n) return;
    st.hist = (st.hist || []).concat([[ts, b.got || 0, lost, n, (b.sent[4] || 0) > 0 ? 'ei' : 'leg']]).slice(-LEARN_KEEP);
    st.hN = (st.hN || 0) + 1; st.hG = (st.hG || 0) + (b.got || 0); st.hL = (st.hL || 0) + lost;
  }
  function learnRate(st, s) {                                             // naujas atsistatymo greičio mėginys (res./val.)
    st.rates = (st.rates || []).concat([Math.round(s)]).slice(-LEARN_KEEP);
    if (st.rates.length >= LEARN_N) {
      st.rate = Math.round(quant(st.rates, 0.5));
      const lo = quant(st.rates, 0.25), hi = quant(st.rates, 0.75);
      st.cont = hi > 0 && lo < CONT_SPREAD * hi; st.rateLo = Math.round(lo);
    } else { st.rate = st.rate != null && st.rates.length > 1 ? Math.round((st.rate + s) / 2) : Math.round(s); st.cont = false; }
  }
  // Tikras pelnas per kario valandą iš paskutinių reidų (null – dar mokomasi, < LEARN_N reidų)
  function raidPph(r, dist) {
    const h = (r && r.hist) || []; if (h.length < LEARN_N || !dist) return null;
    let net = 0, uh = 0;
    for (const e of h) { net += e[1] - e[2]; uh += e[3] * 2 * dist / (e[4] === 'leg' ? FL_SPEED_LEG : FL_SPEED_EI); }
    return uh > 0 ? net / uh : null;
  }
  function vdefLearn(st, b) {
    if (!b || b.defUnits > 0) return;                                     // gynėjai buvo – bazės neįvertinsim
    let att = 0, n = 0, dd = 0;
    for (let i = 0; i < 10; i++) { att += (b.sent[i] || 0) * ATT_R[i]; if (ATT_R[i]) { n += b.sent[i] || 0; dd += b.dead[i] || 0; } }
    if ((b.sent[10] || 0) > 0) att += GM_getValue('heroAttack', 0) || 0;
    if (!att || !n) return;
    let smp;
    if (dd > 0) { const f = Math.min(0.9, dd / n), x = f / (1 - f); st.vdef = Math.round(att * Math.pow(x, 2 / 3)); st.vdefMax = null; smp = st.vdef; }
    else { const x0 = 0.5 / Math.max(0.5, n - 0.5), ub = Math.round(att * Math.pow(x0, 2 / 3)); st.vdefMax = Math.min(st.vdefMax || Infinity, ub); if (st.vdef && st.vdef > ub) st.vdef = ub; smp = Math.min(ub, BASE_VDEF); }   // niekas nežuvo – mėginys = viršutinė riba (atsargiai)
    st.vds = (st.vds || []).concat([smp]).slice(-LEARN_KEEP);
    if (st.vds.length >= LEARN_N) { st.vdef = Math.round(quant(st.vds, 0.5)); st.vdefMax = null; }   // nuo 4 reidų – mediana
  }
  async function reportDefenders(href) {
    try {
      const d = await repDoc(href); if (!d) return null;
      const box = [...d.querySelectorAll('table, div')].filter(e => /^(Besiginantis|Defender)/i.test(clean(e.textContent).trim()) && e.querySelector('[class*="unit"]'))
        .sort((a, b) => a.textContent.length - b.textContent.length)[0];
      if (!box) return null;
      const ids = [...box.querySelectorAll('[class*="unit"]')].map(e => +((String(e.className).match(/\bu(\d{1,2})\b/) || [])[1] || 0)).filter(Boolean);
      const row = [...box.querySelectorAll('tbody tr, tr')].map(tr => [...tr.querySelectorAll('td')].map(td => clean(td.textContent).trim()))
        .find(cells => cells.length >= ids.length && ids.length && cells.slice(0, ids.length).every(c => /^\d+$|^\?$/.test(c)));
      if (!ids.length || !row) return null;
      let def = 0, defInf = 0, units = 0, unknown = false;
      ids.forEach((u, i) => { const n = row[i] === '?' ? (unknown = true, 0) : +row[i]; units += n; def += n * (UNIT_DEF_CAV[u] || 70); defInf += n * (UNIT_DEF_INF[u] || 70); });
      return { def, defInf, units, unknown };
    } catch (e) { return null; }
  }
  // Mažiausias EI kiekis, kuris laimi pilną puolimą be žuvusių (arba su ≤ CLEAR_MAX_DEATHS, jei kitaip neišeina); null – neužtenka EI
  function eiForClear(def, avail, att = EI_ATTACK, extra = 0) {
    const EI_ATTACK = att;                                            // vieneto puolimas (EI 120, Imperionas 70, legionierius 40)
    const D = (def + BASE_VDEF) * CLEAR_SAFETY;                       // + bazinė kaimo gynyba (~250 pagal ataskaitas); atsarga sienai ir netikslumams
    const lossFrac = n => Math.pow(D / (n * EI_ATTACK + extra), 1.5); // pilno puolimo laimėtojo nuostolis (extra – herojaus jėga)
    // žuvusių ≈ n × (D/(n·120))^1.5 ∝ 1/√n – kuo daugiau EI, tuo mažiau žūsta. Jei kažkuris n duoda 0 – imamas mažiausias toks
    // (kiti EI lieka plėšti), kitaip – visi turimi (mažiausi nuostoliai), jei žūtų ne daugiau kaip CLEAR_MAX_DEATHS.
    for (let n = 1; n <= avail; n++) if (n * EI_ATTACK + extra > D && Math.round(n * lossFrac(n)) === 0) return { n, deaths: 0, loss: 100 * lossFrac(n) };
    if (avail * EI_ATTACK + extra > D && Math.round(avail * lossFrac(avail)) <= CLEAR_MAX_DEATHS) return { n: avail, deaths: Math.round(avail * lossFrac(avail)), loss: 100 * lossFrac(avail) };
    return null;
  }
  // Ataskaitos detalės: grobis (eilutė „Grobis“, + premija už gyvūnus) ir puolėjo nuostolis resursais („Prarasti resursai“, 1-as stulpelis)
  async function reportProfit(href) {
    try {
      const d = await repDoc(href); if (!d) return null;
      const nv = e => parseInt(clean(e.textContent).replace(/\D/g, ''), 10) || 0;
      const g = [...d.querySelectorAll('th')].find(e => /^(Grobis|Bounty)$/i.test(e.textContent.trim()));
      const loot = g ? [...g.closest('tr').querySelectorAll('.resourceWrapper .value')].slice(0, 4).reduce((a, e) => a + nv(e), 0) : 0;   // tik 4 resursai (eilutėje dar yra „nešta/talpa“)
      const l = [...d.querySelectorAll('th')].find(e => /^(Prarasti resursai|Resources lost)$/i.test(e.textContent.trim()));
      const lost = l ? nv(l.closest('tr').querySelector('td .value') || { textContent: '0' }) : 0;
      return { loot, lost };
    } catch (e) { return null; }
  }
  const REP_DETAIL_MAX = 30;                                            // tiek ataskaitų atidaroma per vieną skaitymą (likusios – kitą kartą)
  // Ataskaitų skaitymas trunka (daug užklausų), o tuo metu plėšimai/žvalgai keičia tą patį „raids“ – rašant atgal NEPERRAŠYTI jų pakeitimų:
  // imami tik šio skaitymo pakeisti taikiniai, laiko žymos (last, scouted, block…) – didesnė iš abiejų
  function raidsMerge(raids, orig) {
    const fresh = jget('raids', {}) || {};
    for (const k of Object.keys(raids)) {
      if (JSON.stringify(raids[k]) === orig[k]) continue;                   // šis skaitymas nekeitė
      const m = { ...(fresh[k] || {}), ...raids[k] };
      const lifted = (raids[k].liftTs || 0) > ((fresh[k] || {}).liftTs || 0);   // šis skaitymas sąmoningai panaikino draudimą – jo neperrašyti didesniu
      for (const f of ['last', 'scouted', 'block', 'deadUntil', 'lastSent']) { if (lifted && (f === 'block' || f === 'deadUntil')) continue; const a = (fresh[k] || {})[f] || 0, b = raids[k][f] || 0; if (a || b) m[f] = Math.max(a, b); }
      fresh[k] = m;
    }
    jset('raids', fresh);
  }
  async function readRaidReports(rowsIn) {
    const raids = jget('raids', {}), seen = jget('repSeen', []);
    const rOrig = Object.fromEntries(Object.entries(raids).map(([k, v]) => [k, JSON.stringify(v)]));
    repCache = new Map();
    let details = 0, done = 0, capped = false, waiting = false;          // capped / waiting – ne viskas perskaityta (ataskaitų žymeklio stumti negalima)
    const rows = [...rowsIn].reverse();                                  // seniausios pirma – naujesnė informacija perrašo senesnę
    for (const r of rows) {
      const txt = clean(r.textContent).replace(/[−–]/g, '-').replace(/\s+/g, ' ').trim();
      if (/oasis|oaz|Laisva oazė|Unoccupied oasis/i.test(txt)) {          // oazės – kita logika (grobį skaito lastOasisLoot iš sąrašo), BET reidai su NUOSTOLIAIS (geltonas ženklelis) atidaromi: žuvę kariai ir prarasti resursai
        const ic0 = r.querySelector('[class*=iReport]'), lm0 = ic0 && String(ic0.className).match(/iReport(\d)/);
        const a0 = [...r.querySelectorAll('a')].map(x => x.getAttribute('href') || '').find(isRepHref), m0 = txt.match(/\((-?\d+)\|(-?\d+)\)/);
        if (!lm0 || +lm0[1] < 2 || !a0 || !m0) continue;                    // be nuostolių – sąrašo (grobis iš krepšelio) pakanka
        const key0 = 'o' + ((a0.match(/id=([^&]+)/) || [])[1] || txt.slice(0, 80));
        if (seen.includes(key0)) continue;
        if (details >= REP_DETAIL_MAX) { capped = true; break; }
        details++;
        const d0 = await repDoc(a0);                                        // neatidaryta – įrašoma į lankytinų eilę (žmogus ją atidarys, ir ji taps „perskaityta“)
        if (!d0) { if (!(repWaiting(a0) || !navGet(repUrl(a0), 7 * 24 * 60))) seen.push(key0); else waiting = true; continue; }
        try {
          const bt0 = await reportBattle(a0), pr0 = await reportProfit(a0), k0 = (+m0[1]) + '|' + (+m0[2]);
          const sum = v => (v || []).reduce((x, y) => x + y, 0);
          lossAdd(a0, reportTs(txt), bt0, 'o');
          const rec = { ts: reportTs(txt) || Date.now(), lost: pr0 ? pr0.lost : null, loot: pr0 ? pr0.loot : null, dead: bt0 ? sum(bt0.dead) : null, sent: bt0 ? sum(bt0.sent) : null };
          const db0 = jget('oaLossDB', {}); db0[k0] = [rec, ...(db0[k0] || []).filter(x => x.ts !== rec.ts)].slice(0, 4);
          const keys0 = Object.keys(db0); if (keys0.length > 300) keys0.sort((x, y) => ((db0[y][0] || {}).ts || 0) - ((db0[x][0] || {}).ts || 0)).slice(300).forEach(x => delete db0[x]);
          jset('oaLossDB', db0);
          try {                                                             // v21.76: gyvūnų atsikūrimo greitis (legionierių reidai į oazes)
            if (bt0 && rec.ts) {
              const sT = sentBefore(k0, rec.ts), n1 = (bt0.sent[0] || 0), tot = (bt0.sent || []).slice(0, 10).reduce((a, b) => a + (b || 0), 0), d1 = bt0.dead[0] || 0;
              if (sT && n1 >= 10 && n1 === tot && d1 >= 2 && d1 < 0.9 * n1) { const fr = d1 / n1, xx = fr / (1 - fr); regrowAdd(n1 * UNIT_ATT_R.t1 * Math.pow(xx, 2 / 3), (rec.ts - sT) / 3600000 + EV_TILE_AGE_H); }
            }
          } catch (e) {}
          try {                                                             // išmokti faktinę gynybą: žuvusiųjų dalis f → x = f/(1−f), D = puolimas·x^(2/3); lyginam su prognoze siuntimo metu
            const pr1 = jget('oaPred', {})[k0];
            if (pr1 && bt0 && rec.ts >= pr1.ts - 5 * 60000 && rec.ts - pr1.ts < 4 * 3600000 && pr1.DI > 0) {
              let att = 0, n = 0, dd = 0;
              for (let i = 0; i < 10; i++) if (ATT_R[i]) { att += (bt0.sent[i] || 0) * ATT_R[i]; n += bt0.sent[i] || 0; dd += bt0.dead[i] || 0; }
              if (n >= 10 && dd >= 5 && dd < 0.9 * n) {
                const f = dd / n, x = f / (1 - f), Dact = att * Math.pow(x, 2 / 3), ratio = Math.min(4, Math.max(0.7, Dact / pr1.DI));
                const g = jget('oaGrow', { r: ratio, n: 0 }); g.r = g.n ? Math.round((0.6 * g.r + 0.4 * ratio) * 100) / 100 : Math.round(ratio * 100) / 100; g.n = (g.n || 0) + 1; jset('oaGrow', g);
                const pd = jget('oaPred', {}); delete pd[k0]; jset('oaPred', pd);
                log(`Oazė ${k0}: prognozuota gynyba ${Math.round(pr1.DI)}, faktinė ~${Math.round(Dact)} (×${ratio.toFixed(2)}) → gyvūnų augimo koeficientas dabar ×${g.r}`);
              }
            }
          } catch (e) {}
          log(`Oazės ataskaita ${k0}: žuvo ${rec.dead === null ? '?' : rec.dead}/${rec.sent === null ? '?' : rec.sent}, prarasta ${rec.lost === null ? '?' : rec.lost} res., grobis ${rec.loot === null ? '?' : rec.loot}${rec.dead > 0 && !rec.lost ? ' (nuostolio eilutės ataskaitoje nerasta)' : ''}`);
        } catch (e) {}
        seen.push(key0);
        continue;
      }
      const kind = /raids|reidu/i.test(txt) ? 'raids' : /scout|ištyrė|žvalg/i.test(txt) ? 'scouts' : /attacks|atakavo|užpuolė/i.test(txt) ? 'attacks' : '';
      if (!kind) continue;
      const a = [...r.querySelectorAll('a')].map(x => x.getAttribute('href') || '').find(isRepHref);
      if (!a) continue;
      const key = 'r' + ((a.match(/id=([^&]+)/) || [])[1] || txt.slice(0, 80));   // ataskaitos id (tekstas keičiasi: „šiandien“ → „vakar“)
      if (seen.includes(key)) continue;
      if (details >= REP_DETAIL_MAX) { capped = true; break; }            // nepažymim „matyta“ – perskaitysim kitą kartą
      details++;
      const rc = await reportCoords(a);
      if (!rc && (repWaiting(a) || !navGet(repUrl(a), 7 * 24 * 60))) { waiting = true; continue; }   // ataskaita dar neatidaryta – kitą kartą
      if (!rc) { log('Ataskaita: koordinačių nerasta –', key); seen.push(key); continue; }
      seen.push(key);
      if (!rc.mine || rc.defOwn) continue;                                // ne mūsų puolimas (mus puola) arba savas kaimas
      done++;
      const m = [null, kind, rc.def.x, rc.def.y];
      const repTs = reportTs(txt) || Date.now();
      const k = m[2] + '|' + m[3];
      const st = raids[k] || { good: 0, bad: 0 };
      const ic = r.querySelector('.iReport');
      let res = ic ? +((String(ic.className).match(/iReport(\d+)/) || [])[1] || 0) : 0;
      if (res === 15) res = 1; else if (res === 16) res = 2; else if (res === 17) res = 3;   // žvalgybos ataskaitų ikonos
      let bt = null;
      if (m[1] === 'raids' || m[1] === 'attacks') {
        st.stockTs = 0;                                                   // po puolimo likutis nežinomas – kitas reidas pagal šį grobį („aklas“, be naujos žvalgybos)
        bt = await reportBattle(a);
        if (bt) lossAdd(a, repTs, bt, 'r');
        if (bt) { vdefLearn(st, bt); learnRaid(st, bt, repTs);
          // atsistatymo greitis: ankstesnis reidas NEpilnu maišu (kaimą ištuštinom), šis irgi NEpilnu – parneštas kiekis = tikras susikaupimas per tarpą
          if (repTs > (st.lastRaidTs || 0) && st.lastRaidTs && st.lastCap && st.lastLoot < 0.95 * st.lastCap && bt.cap && bt.got < 0.95 * bt.cap && bt.defUnits === 0) {
            const h = (repTs - st.lastRaidTs) / 3600000;
            if (h >= 0.3) learnRate(st, bt.got / h);
          }
          if (repTs >= (st.lastRaidTs || 0)) { st.lastLoot = bt.got; st.lastCap = bt.cap; st.lastRaidTs = repTs; st.lastDefU = bt.defUnits; } }
      }
      if (res === 1) { st.good++; if (m[1] !== 'scouts') st.negRun = 0; if (m[1] === 'attacks') { st.clear = false; st.cleared = Date.now(); st.def = 0; } }
      else if (res === 2 && m[1] === 'scouts') { st.bad++; st.block = Date.now() + 24 * 3600000; }
      else if (res === 2) {
        // Laimėta su nuostoliais = taikinys turi gynėjų. Strategija: vieną kartą „numušti defą“ (pilnas puolimas), paskui siurbti.
        // Vertinam KAUPIAMĄ pelną per taikinį (ne vieno reido): jei per kelis reidus grobis ≥ RAID_PROFIT_RATIO × nuostoliai – tęsiam.
        let pr = await reportProfit(a);
        if (!pr && bt && bt.got > 0) pr = { loot: bt.got, lost: (bt.dead || []).reduce((x, y, i) => x + y * (i === 4 ? EI_COST : 450), 0), est: true };   // nuostolių eilutės nėra – vertinam pagal žuvusių skaičių
        if (pr) {
          const strong = pr.loot >= STRONG_MIN_LOOT && pr.loot >= PROFIT_STRONG * pr.lost;   // grobis daug didesnis už nuostolį – kiek žuvo, nesvarbu
          st.lootSum = (st.lootSum || 0) + pr.loot; st.lostSum = (st.lostSum || 0) + pr.lost; st.n = (st.n || 0) + 1;
          // NUOSTOLIŲ TAISYKLĖ (v21.59): vertinam paskutinius PLG_N reidų (ne visą istoriją) ir minusinių seriją; vienas žuvęs EI (bazinė gynyba) – normalu.
          //  • ≥ 50 % siųstų žuvo (nestiprus pelnas) → atsirado gynėjų: pauzė 3 val. ir žvalgyba
          //  • PLG_NEG_RUN reidų iš eilės, kur grobis < žuvusiųjų kaina, ar paskutinių PLG_N suma neigiama (≥ 5 reidai) → 12 val.
          const sumA = v => (v || []).reduce((x, y) => x + y, 0), sentN = bt ? sumA(bt.sent) : 0, deadN = bt ? sumA(bt.dead) : 0, heavy = sentN >= 3 && deadN >= 0.5 * sentN;
          st.pl = (st.pl || []).concat([[pr.loot, pr.lost]]).slice(-PLG_N);
          st.negRun = pr.loot < pr.lost ? (st.negRun || 0) + 1 : 0;
          if (strong) {
            if (repTs >= (st.lastRaidTs || 0) - 1) st.lastDefU = 0;                // gynėjų įrašas nebeverčia žvalgyti iš naujo / neatima „karšto“ statuso
            st.lastStrong = repTs;
            if (st.block && st.block === st.blockList) { st.block = 0; st.blockList = 0; st.liftTs = Date.now(); }   // TIK sąrašo žingsnio blokas (jis užblokavo dar neperskaitęs ataskaitos); kitų priežasčių blokų neliečiam
            if (m[1] === 'attacks') { st.clear = false; st.cleared = Date.now(); }
            else if (st.clear && !st.cleared) st.clear = false;
            st.good++; st.bad = Math.max(0, (st.bad || 0) - 1);
            log(`Puolimas ${m[2]}|${m[3]}: grobis ${pr.loot}, prarasta ${pr.lost}${pr.est ? ' (įvertis)' : ''} → PELNINGA (×${pr.lost ? (pr.loot / pr.lost).toFixed(1) : '∞'}), tęsiam, blokų nėra`);
          } else {
            if (m[1] === 'raids' && !st.cleared) st.clear = true;                     // kitas siuntimas – valymo puolimas
            if (m[1] === 'attacks') { st.clear = false; st.cleared = Date.now(); st.def = 0; }   // valymas įvykdytas
            const sL = st.pl.reduce((x, y) => x + y[0], 0), sD = st.pl.reduce((x, y) => x + y[1], 0);
            const why = heavy ? `žuvo ${deadN}/${sentN} – gynėjai, pauzė 3 val. ir žvalgyba` : st.negRun >= PLG_NEG_RUN ? `${st.negRun} minusiniai reidai iš eilės` : st.pl.length >= 5 && sL < sD ? `paskutinių ${st.pl.length} reidų suma neigiama (${sL}/${sD})` : '';
            const ok = !why;
            if (ok) st.good++; else { st.bad++; if (heavy) { st.block = Date.now() + 3 * 3600000; st.defTs = 0; st.clear = false; } else { st.block = Date.now() + 12 * 3600000; } }
            log(`Puolimas ${m[2]}|${m[3]}: grobis ${pr.loot}, prarasta ${pr.lost}; paskutiniai ${st.pl.length}: ${sL}/${sD} → ${ok ? (st.clear ? 'kitą kartą numušim gynybą' : 'tęsiam') : 'sustabdyta: ' + why}`);
          }
        } else st.bad++;
      }
      else if (res === 3) { st.bad += 3; st.clear = false; st.block = Date.now() + 3 * 3600000; st.defTs = 0; st.negRun = (st.negRun || 0) + 1; }   // visi žuvo – gynėjai: pauzė 3 val., po jos – žvalgyba (anksčiau 48 val. be žvalgybos)
      if (st.bad >= 3 && st.bad > 2 * st.good) st.block = Date.now() + 24 * 3600000;
      if (m[1] === 'scouts' && res === 3) {                               // žvalgas žuvo (gynėjai turi žvalgų gynybos): taikinys išimamas 24 val.; po to – tik jei gyventojų nebeaugo
        const farmsAll = jget('farms', {}), fm = farmsAll[k], lastPop = x => x && x.hist && x.hist.length ? (x.hist[x.hist.length - 1] || [0, 0])[1] : 0, pop = lastPop(fm);
        // AKTYVUS žaidėjas (turi aljansą ar kelis kaimus) – kaimas išimamas SAVAITEI; anksčiau – tik jei NEAUGO NĖ VIENO jo kaimo populiacija
        const pl = fm ? String(fm.player || '') : '', pv = pl ? Object.entries(farmsAll).filter(([, x]) => String(x.player || '') === pl) : [];
        const actP = !!(fm && (tagNorm(fm.ally) || pv.length >= 2));
        st.scoutDead = true; st.deadPop = pop; st.deadTs = repTs; st.deadPlayer = pl; st.deadActive = actP;
        const pe = plDeadNote(pl, repTs, fm && fm.ally); if (pe) log(`Žvalgas žuvo pas žaidėją „${pl}“ (${pe.n}-a mirtis): VISI jo kaimai nežvalgomi ir nepuolami iki ${new Date(pe.until).toLocaleDateString('lt-LT')}`);
        st.deadPops = Object.fromEntries(pv.map(([pk, x]) => [pk, lastPop(x)]));
        st.deadUntil = repTs + (actP ? 7 * 24 : 24) * 3600000; st.block = st.deadUntil; st.bad = Math.max(0, st.bad - 3);
        log(`Žvalgas žuvo ${k} (${pl || '?'}${fm && fm.ally ? ' [' + strip0(fm.ally) + ']' : ''}, kaimų ${pv.length}, gyv. ${pop}): taikinys išimtas ${actP ? '7 d. (aktyvus žaidėjas; anksčiau – tik jei neaugs nė vienas jo kaimas)' : '24 val.'}`);
      }
      if (m[1] === 'scouts') {
        st.scoutRes = res;
        if (res === 1) {                                                  // žvalgyba pavyko – perskaityti gynėjus
          const dd = await reportDefenders(a);
          st.scoutDead = false;                                           // žvalgyba pavyko – ankstesnė mirtis nebesvarbi
          if (dd) {
            st.def = dd.def; st.defInf = dd.defInf; st.defUnits = dd.units; st.defTs = repTs; st.clear = dd.units > 0;
            const sk = await reportStock(a); if (sk !== null) { st.stock = sk; st.stockV = 2; st.stockTs = repTs + 59000; }
            if (sk !== null) {                                            // slėptuvės paslepia beveik viską – po 2 tokių žvalgybų iš eilės nežvalgom, kol nepasikeis gyventojų skaičius
              const fm = jget('farms', {})[k], pop = fm && fm.hist && fm.hist.length ? (fm.hist[fm.hist.length - 1] || [0, 0])[1] : 0;
              if (sk < CRANNY_LOW) { st.zeroN = (st.zeroN || 0) + 1; st.zeroPop = pop; } else st.zeroN = 0;
            }   // ataskaitos laikas – minutės tikslumu
            log(`Žvalgyba ${m[2]}|${m[3]}: gynėjų ${dd.units}, gynyba prieš raitelius ~${dd.def}${sk !== null ? `, resursų ${sk}` : ''}`);
          }
          else log(`Žvalgyba ${m[2]}|${m[3]}: gynėjų perskaityti nepavyko (ataskaitos forma kitokia)`);
        }
      }
      raids[k] = st;
    }
    raidsMerge(raids, rOrig); jset('repSeen', seen.slice(-600));
    if (details) log(`Ataskaitos: atidaryta ${details}, mūsų puolimų/žvalgybų ${done}${capped ? ' (limitas – likusios kitą kartą)' : ''}${waiting ? ' (dalis dar neatidaryta)' : ''}`);
    return { capped, waiting };
  }
  // Grobio dydis iš žvalgybos: siunčiam tiek EI, kad viską išneštų vienu kartu (EI neša 100); per mažai grobio – neapsimoka
  const EI_CARRY = 100, STOCK_MARGIN = 1.08, RAID_MIN_STOCK = 50, CRANNY_LOW = 50;   // KAIMAI: parneša bent 50 be nuostolių – verta
  const crannyBarred = (r, f) => !!(r && (r.zeroN || 0) >= 2 && (f.pop || 0) === (r.zeroPop || 0));   // slėptuvės slepia viską, kaimas nesikeičia
  // Apsimokėjimas: net be gynėjų kaimas turi ~250 bazinės gynybos – kiekvienas reidas kainuoja ~1 EI (≈1410 resursų). Pulti tik jei grobis ≥ RAID_WORTH × nuostolis
  const EI_COST = 1410, BASE_VDEF = 250, RAID_WORTH = 1;     // KAIMAI: su nuostoliais – tik jei grobis didesnis už žuvusiųjų kainą (minusinių nepuolam)
  // Žvalgas žuvo: taikinys išimtas 24 val.; po to pulti/žvalgyti vėl tik jei gyventojų skaičius nepadidėjo (kyla – aktyvus žaidėjas su žvalgų gynyba – paliekam)
  // Mažiausias EI kiekis, su kuriuo reidas į šį taikinį apsimoka (0 – neapsimoka niekada)
  // DIDESNĖ GRUPĖ – MAŽIAU ŽUVUSIŲ: plėšime žūsta n·x/(1+x), x = (D/(n·puolimas))^1.5 → ∝ 1/√n; žaidimas apvalina, todėl pakankamai didelė grupė
  // dažnai nepraranda NĖ VIENO. Renkamas n, kuriam (grobis − žuvusiųjų kaina) didžiausias; lygiu atveju – mažesnis (kiti kariai lieka kitiems taikiniams)
  const vdefOf = r => r && r.vdef != null ? r.vdef * 1.15 : r && r.vdefMax != null ? Math.min(BASE_VDEF, r.vdefMax) : BASE_VDEF;   // šio kaimo bazinė gynyba (išmokta iš mūsų reidų), kitaip – vidurkis
  const raidDeaths = (n, att, def, vd = BASE_VDEF) => { const x = Math.pow(((def || 0) * CLEAR_SAFETY + vd) / (n * att), 1.5); return Math.round(n * x / (1 + x)); };
  // v21.65: TURTINGAS taikinys (žvalgyba rodo ≥ RICH_STOCK resursų): 100 EI riba netinka – 100 EI neša tik 10 000, o su gynėjais jų žūva už daugiau, todėl kaimas su 300 000 resursų būdavo paliekamas.
  // Tokiam leidžiam iki RICH_MAX_EI: daugiau EI = daugiau grobio IR mažiau žuvusių (žūtys ∝ 1/√n).
  const RICH_STOCK = 20000, RICH_MAX_EI = 1500;
  const eiCap = r => (r && (r.stock || 0) >= RICH_STOCK) ? RICH_MAX_EI : CLEAR_MAX_EI;
  function eiRaidPlan(r, avail, cap = eiCap(r)) {
    if (!r || !r.stock) return null;
    let best = null;
    for (let n = RAID_MIN_EI; n <= Math.min(avail, cap); n++) {
      if (n * EI_ATTACK <= (r.def || 0) * CLEAR_SAFETY + vdefOf(r)) continue;    // pralaimėtume
      const d = raidDeaths(n, EI_ATTACK, r.def, vdefOf(r)), loot = Math.min(r.stock, n * EI_CARRY), v = loot - d * EI_COST;
      if (loot < RAID_WORTH * d * EI_COST || v <= 0 || loot < RAID_MIN_STOCK) continue;
      if (!best || v > best.v) best = { n, deaths: d, loot, v };
    }
    return best;
  }
  const eiNeedFor = r => { if (!r || !r.stock) return 0; const cap = eiCap(r); for (let n = RAID_MIN_EI; n <= cap; n++) if (eiRaidPlan(r, n, n) && eiRaidPlan(r, n, n).n === n) return n; return 0; };   // kiek EI reikia geriausiam plėšimui (0 – neapsimoka)
  // PĖSTININKŲ reidas pagal žvalgybos resursus: legionierius kainuoja ~400, imperionas ~600 (EI – 1410), neša po 50.
  // Grąžina { troops, n, loot, deaths } jei apsimoka (grobis ≥ RAID_WORTH × tikėtinas nuostolis), kitaip null
  function infPlan(r, imp, leg) {
    if (!r || !r.stock) return null;
    let best = null;
    for (let n = INF_MIN; n <= Math.min(imp + leg, INF_MAX); n++) {
      const a = Math.min(imp, n), l = n - a;                                // imperionai pirmiau (stipresni)
      const att = a * 70 + l * 40, D = (r.defInf || 0) * CLEAR_SAFETY + vdefOf(r);
      if (att <= D) continue;
      const x = Math.pow(D / att, 1.5), f = x / (1 + x), dA = Math.round(a * f), dL = Math.round(l * f);   // žaidimas apvalina kiekvienam tipui
      const deaths = dA + dL, lost = dA * 600 + dL * 400, loot = Math.min(r.stock, n * 50), v = loot - lost;
      if (loot < RAID_WORTH * lost || v <= 0 || loot < RAID_MIN_STOCK) continue;
      if (!best || v > best.v) { const troops = {}; if (a) troops.t3 = a; if (l) troops.t1 = l; best = { troops, n, loot, deaths, v }; }
    }
    return best;
  }

  // EI kaupimas: yra vertas taikinys, bet EI namie per mažai – EI į oazes nesiunčiami, kol susikaups
  const eiHoldNow = () => { const h = (jget('eiHold', {}) || {})[DID]; return h && h.until > Date.now() ? h : null; };
  const strip0 = t => String(t || '').replace(/<[^>]*>/g, '').trim();
  // žaidėjo, kurio kaime žuvo žvalgas, NĖ VIENO kaimo populiacija neaugo nuo žūties (ir praėjo ≥ 24 val.) – tikėtina neaktyvus
  const playerStill = (r, now) => {
    if (!r.deadPlayer || !r.deadPops || now - (r.deadTs || 0) < 24 * 3600000) return false;
    const farms = jget('farms', {}), lastPop = x => x && x.hist && x.hist.length ? (x.hist[x.hist.length - 1] || [0, 0])[1] : 0;
    const pv = Object.entries(farms).filter(([, x]) => String(x.player || '') === r.deadPlayer);
    return pv.length > 0 && pv.every(([pk, x]) => r.deadPops[pk] !== undefined && lastPop(x) <= r.deadPops[pk]);
  };
  // v22.23: ŽAIDĖJO LYGIO draudimas – jei žaidėjo kaime žuvo žvalgas, NEŽVALGOM IR NEPUOLAM nė vieno jo kaimo (anksčiau draudimas buvo tik to vieno kaimo ir
  // nuimamas po 24 val., jei jo gyventojai neaugo). Kartojasi mirtys – draudimas ilgėja: 1-a → 14 d., 2-a → 60 d., 3-ia → ~10 metų (iš esmės visam laikui).
  const PL_DEAD_DAYS = [14, 60, 3650];
  const plKey = n => String(n || '').trim().toLowerCase();
  function plDeadLedger() {
    let L = jget('plDead', null);
    if (!L) {                                                              // pirmas kartas: perkeliam jau žinomas mirtis iš kaimų duomenų
      L = {}; const raids = jget('raids', {}) || {};
      for (const k of Object.keys(raids)) { const r = raids[k]; if (r && r.scoutDead && r.deadPlayer) { const q = plKey(r.deadPlayer), t = r.deadTs || Date.now(); if (!L[q] || t > L[q].ts) L[q] = { n: 1, ts: t, until: t + PL_DEAD_DAYS[0] * 86400000, name: r.deadPlayer }; } }
      jset('plDead', L);
    }
    return L;
  }
  function plDeadNote(player, ts, ally) {
    const q = plKey(player); if (!q || q === 'oazė') return null;
    const L = plDeadLedger(), e = L[q] || { n: 0, ts: 0 };
    if (ts <= (e.ts || 0)) return e;                                       // ta pati ataskaita (ar senesnė) – nebeskaičiuojam antrą kartą
    const n = e.n + 1; L[q] = { n, ts, until: ts + PL_DEAD_DAYS[Math.min(n, PL_DEAD_DAYS.length) - 1] * 86400000, name: player, ally: ally || e.ally || '' };
    jset('plDead', L); return L[q];
  }
  const plDeadHold = (f, now) => { const q = plKey(f && f.player); if (!q) return false; const e = plDeadLedger()[q]; return !!(e && now < e.until); };
  const scoutBarred = (r, f, now) => plDeadHold(f, now) || !!(r && r.scoutDead && (now < (r.deadUntil || 0) ? !(r.deadActive && playerStill(r, now)) : (f.pop || 0) > (r.deadPop || 0)));
  const eiDeaths = (n, def) => { const x = Math.pow(((def || 0) + BASE_VDEF) / (n * EI_ATTACK), 1.5); return Math.max(1, n * x / (1 + x)); };
  const stockFreshFor = (r, f, now) => r && r.stock !== undefined && r.stockV === 2 && now - (r.stockTs || 0) < (isNatar(f) ? NATAR_SCOUT_H : r.stock < 500 ? 12 : 6) * 3600000 && (r.last || 0) <= (r.stockTs || 0) + 5000;   // beveik viskas slėptuvėse – žvalgom rečiau (12 val.)
  const worthRaid = (r, nMax) => !!eiRaidPlan(r, nMax);
  // KAIMAS ŽINOMAI BE GYNĖJŲ (žvalgyta ar aljansiečių ataskaita) – nebežvalgom iki SCOUT_RECHECK_H val. ir nebent plėšimo ataskaitoje pasirodė gynėjų
  const clearKnown = (rc, now) => !!rc && rc.scoutRes === 1 && (rc.defUnits === 0 || rc.def === 0) && now - (rc.defTs || 0) <= SCOUT_RECHECK_H * 3600000 && !((rc.lastDefU || 0) > 0 && (rc.lastRaidTs || 0) > (rc.defTs || 0));
  // „AKLAS“ reidas be žvalgybos: tikėtinas resursų kiekis pagal paskutinį grobį (null – reikia žvalgybos)
  //  • paskutinis maišas pilnas → daugiau nei parnešėm: ×1,5 maišo talpos
  //  • ne pilnas → kaimą ištuštinom: tiek, kiek susikaupė nuo to laiko (išmokta atsistatymo greitis, kitaip – tiek, kiek parnešėm)
  function blindEst(f, rc, now) {
    if (!rc || isNatar(f) || !clearKnown(rc, now)) return null;
    const al = rc.ally;                                                     // aljansiečių ataskaita (be gynėjų, naujesnė už mūsų reidą): tikėtinas grobis = tiek, kiek jie parnešė
    if (al && al.units === 0 && al.loot > 0 && now - al.ts < 12 * 3600000 && (rc.last || 0) < al.ts && al.ts > (rc.lastRaidTs || 0)) return al.loot;
    if ((rc.lastRaidTs || 0) > (rc.stockTs || 0) && rc.lastCap) {
      if (rc.lastLoot >= 0.95 * rc.lastCap) return Math.round(rc.lastCap * BLIND_RAMP);   // pilnas maišas, gynėjų nebuvo – oazėje dar daug: būrys auga sparčiai (anksčiau ×1,5 – per lėtai, kaimas 010: kelis reidus po 1–2 žuvusius EI, o aljansietis ten nešė 16 000)
      if (rc.rate != null) {
        const hit = Math.max(rc.lastRaidTs, (rc.last || 0) > rc.lastRaidTs && f && f.dist ? rc.last + f.dist / FL_SPEED_EI * 3600000 : 0);   // dar neperskaityta banga (pasiųsta, ataskaitos nėra) pasieks kaimą ~ siuntimas + kelionė – nuo to laiko ir kaupiasi
        return Math.round(Math.min(Math.max(rc.cont && rc.rateLo != null ? rc.rateLo : rc.rate, BLIND_RATE_FLOOR) * Math.max(0, now - hit) / 3600000 * 1.3, rc.lastCap * 1.5));
      }
      return rc.lastLoot;
    }
    return rc.stockV === 2 ? rc.stock : null;
  }
  async function reportStock(href) {
    try {
      const d = await repDoc(href); if (!d) return null;
      const th = [...d.querySelectorAll('th')].find(e => /^(Resursai|Resources)$/i.test(e.textContent.trim())); if (!th) return null;
      // eilutė: mediena, molis, geležis, grūdai, SLĖPTUVĖ (paslėpta kiekvienos rūšies), GROBTINA (žaidimo apskaičiuota) – imam grobtiną
      const v = [...th.closest('tr').querySelectorAll('.resourceWrapper .value')].map(e => parseInt(clean(e.textContent).replace(/\D/g, ''), 10) || 0);
      if (v.length >= 6) return v[5];
      if (v.length === 5) return v.slice(0, 4).reduce((a, x) => a + Math.max(0, x - v[4]), 0);
      return v.length === 4 ? v.reduce((a, b) => a + b, 0) : null;
    } catch (e) { return null; }
  }
  const NATAR_SCOUT_H = 2;          // natarų žvalgyba galioja tik tiek valandų (jų kariai kaupiasi) – po to žvalgoma iš naujo
  const RAID_NATARS = true;         // natarų kaimai (ne Pasaulio stebuklo) – plėšimo taikiniai; žvalgyba prieš puolant, kaip ir žaidėjams
  const isNatar = f => /^Natars$/i.test((f.player || '').trim());
  // Draugai – NIEKADA nepulti: savo aljansas, jo sąjungos ir nepuolimo paktai (iš aljanso „Duomenų“), taip pat savo aljanso „sparnai“ (AFU → AFU-A, AFU-C…)
  // TAVO SĄRAŠAS: šių aljansų (ir jų „sparnų“, pvz. WLV-2) NEpulti, NEžvalgyti, NEplėšti – kaip savo aljanso
  // v22.77: sąrašas redaguojamas meniu („Nepulti: aljansai / žaidėjai“). Pirmą kartą į jį perkeliamas ankstesnis įrašas skripte (WLV).
  const NO_ATTACK_TAGS = [];
  if (!GM_getValue('noAttackInit', false)) { const cur = jget('noAttackTags', []) || []; jset('noAttackTags', [...new Set(['WLV', ...cur])]); GM_setValue('noAttackInit', true); }
  const nameNorm = n => clean(String(n || '').replace(/<[^>]*>/g, '')).trim().toLowerCase();
  const isNoAttackPlayer = n => { const t = nameNorm(n); return !!t && (jget('noAttackPlayers', []) || []).map(nameNorm).some(x => x && x === t); };
  const tagNorm = t => String(t || '').replace(/<[^>]*>/g, '').toLowerCase().replace(/[^a-z0-9ąčęėįšųūž\-]/g, '');   // žemėlapyje „WLV™<br />“ → „wlv“
  const isNoAttack = tag => { const t = tagNorm(tag); return !!t && [...NO_ATTACK_TAGS, ...(jget('noAttackTags', []) || [])].map(tagNorm).some(n => n && (t === n || t.startsWith(n + '-'))); };
  const isMyAlly = f => {
    if (f && isNoAttackPlayer(f.player)) return true;                      // v22.77: žaidėjas „nepulti“ sąraše (bet kuriame aljanse ar be jo)
    const my = tagNorm(GM_getValue('myAlly', '')), tag = tagNorm(f.ally);     // žemėlapio žymė būna su „<br />“ – be valymo savo aljanso neatpažindavo
    if (!tag) return false;
    if (isNoAttack(tag)) return true;
    if (my && (tag === my || tag.startsWith(my + '-') || my.startsWith(tag + '-'))) return true;
    if (f.aid && (jget('friendAids', []).includes(+f.aid) || jget('diploAids', []).includes(+f.aid))) return true;
    return jget('friendTags', []).map(tagNorm).includes(tag) || jget('diploTags', []).map(tagNorm).includes(tag);
  };
  // v23.12: DIPLOMATIJA. Aljanso profilyje sąjungos / nepuolimo paktai / karai yra bloke .description2 (anksčiau ieškota .description1 – nerasdavo nieko).
  //  Be to, mūsų profilis diplomatijos gali nerodyti (gyvai TAYFA – nerodo), bet KITŲ profiliuose matosi, pvz. RED: „Nepuolimo paktas su TAYFA“.
  //  Todėl peržiūrimi ir top aljansų profiliai: kas mus įrašęs į sąjungą ar nepuolimo paktą – draugas (nepuolam, nežvalgom).
  function parseDiplo(d) {
    const el = d && d.querySelector('.description2'); const out = { ally: [], nap: [], war: [] }; if (!el) return out;
    const w = d.createTreeWalker(el, 5); let sec = null, n;               // 5 = SHOW_ELEMENT | SHOW_TEXT
    while ((n = w.nextNode())) {
      if (n.nodeType === 3) { const t = n.textContent.trim(); if (/Sąjung|Konfeder|Confeder|Allian/i.test(t)) sec = 'ally'; else if (/Nepuolim|Non-?aggression|NAP\b|pakt/i.test(t)) sec = 'nap'; else if (/Kar[ao]|War\b/i.test(t)) sec = 'war'; }
      else if (n.tagName === 'A' && sec) { const id = +(((n.getAttribute('href') || '').match(/\/alliance\/(\d+)/) || [])[1] || 0); if (id) out[sec].push({ id, tag: clean(n.textContent).trim().toLowerCase() }); }
    }
    return out;
  }
  const DIPLO_EVERY_H = [48, 52], DIPLO_PER_RUN = 6, DIPLO_TOP_PAGES = 3;
  const diploDue = () => { const st = jget('diplo', null); return !!GM_getValue('myAlly', '') && (!st || (st.cur != null) || Date.now() >= (st.next || 0)); };
  async function diploScan() {
    const my = tagNorm(GM_getValue('myAlly', '')); if (!my) return;
    const st = jget('diplo', null) || {}, now = Date.now();
    try {
      if (st.cur == null) {                                                // naujas ratas: top aljansų sąrašas
        const list = [];
        for (let pg = 1; pg <= DIPLO_TOP_PAGES; pg++) {
          await sleep(rand(...BG_PAGE_GAP), true);
          const d = new DOMParser().parseFromString(await (await fetch('/statistics/alliance' + (pg > 1 ? '?page=' + pg : ''), { credentials: 'include' })).text(), 'text/html');
          for (const a of d.querySelectorAll('a[href*="/alliance/"]')) { const id = +(((a.getAttribute('href') || '').match(/\/alliance\/(\d+)/) || [])[1] || 0), tag = clean(a.textContent).trim().toLowerCase(); if (id && tag && !list.some(x => x.id === id)) list.push({ id, tag }); }
        }
        const me = list.find(x => tagNorm(x.tag) === my); if (me) st.myAid = me.id;
        st.list = list.filter(x => tagNorm(x.tag) !== my); st.cur = 0; st.found = [];
        { await sleep(rand(...BG_PAGE_GAP), true);                         // mūsų pačių profilis
          const d = new DOMParser().parseFromString(await (await fetch('/alliance/profile', { credentials: 'include' })).text(), 'text/html'), dp = parseDiplo(d);
          for (const x of [...dp.ally, ...dp.nap]) st.found.push({ id: x.id, tag: x.tag, why: 'mūsų profilis' }); }
      }
      for (let i = 0; i < DIPLO_PER_RUN && st.cur < st.list.length; i++, st.cur++) {
        const a = st.list[st.cur];
        await sleep(rand(...BG_PAGE_GAP), true);
        const d = new DOMParser().parseFromString(await (await fetch('/alliance/' + a.id, { credentials: 'include' })).text(), 'text/html'), dp = parseDiplo(d);
        const hit = [...dp.ally.map(x => ({ ...x, s: 'sąjunga' })), ...dp.nap.map(x => ({ ...x, s: 'nepuolimo paktas' }))].find(x => (st.myAid && x.id === st.myAid) || tagNorm(x.tag) === my);
        if (hit && !st.found.some(f => f.id === a.id)) st.found.push({ id: a.id, tag: a.tag, why: hit.s });
      }
      if (st.cur >= st.list.length) {
        jset('diploAids', st.found.map(f => f.id)); jset('diploTags', st.found.map(f => f.tag));
        log(`Diplomatija: draugai (nepuolam) – ${st.found.map(f => f.tag.toUpperCase() + ' (' + f.why + ')').join(', ') || 'nerasta'}`);
        if (st.found.length) actLog(`Diplomatija: nepuolami aljansai – ${st.found.map(f => f.tag.toUpperCase()).join(', ')}`);
        st.cur = null; st.list = []; st.next = now + rand(...DIPLO_EVERY_H) * 3600000;
      }
    } catch (e) { log('Diplomatijos klaida:', e && e.message); st.cur = null; st.next = now + 30 * 60000; }
    jset('diplo', st);
  }
  async function friendsChore() {                                        // aljanso puslapis (atidaromas, kaip žmogus), kas ~1 val.
    if (Date.now() < (GM_getValue('friendsNext', 0) || 0)) return;
    GM_setValue('friendsNext', Date.now() + rand(50, 70) * 60000);
    try {
      const d = navDoc('/alliance/profile', 90);                          // aljanso puslapis – ATIDAROMAS
      if (!d) { GM_setValue('friendsNext', Date.now() + rand(8, 15) * 60000); return; }
      const txt = clean((d.querySelector('#content') || d.body).textContent || '').replace(/\s+/g, ' ');
      const tm = txt.match(/(?:Sutrumpinimas|Tag)\s+(\S+)/i);
      if (!tm) return;                                                    // neatpažinau (ar aljanso nėra) – paliekam, kas žinoma (saugiau)
      if (tm[1] !== GM_getValue('myAlly', '')) log('Aljansas:', GM_getValue('myAlly', '') || '–', '→', tm[1]);
      GM_setValue('myAlly', tm[1]);
      const dp = parseDiplo(d), links = [...dp.ally, ...dp.nap];           // v23.12: sąjungos + nepuolimo paktai (.description2)
      jset('friendAids', links.map(x => x.id)); jset('friendTags', links.map(x => x.tag));
      GM_setValue('friendsNote', `${tm[1]} + ${links.map(x => x.tag.toUpperCase()).join(', ') || '–'}`);
    } catch (e) { log('Aljanso draugų klaida:', e && e.message); }
  }
  // v21.74: ALIJANSŲ REITINGAS – aljanso narių nežvalgom/nepuolam tik jei jų aljansas yra TOP N (numatyta 10); 11+ aljansų nariai – galima (jei reitingas žinomas)
  const ALLY_TOP_N = () => Math.max(0, +GM_getValue('allyTopN', 10) || 0);
  async function rankChore() {
    if (Date.now() < (GM_getValue('rankNext', 0) || 0)) return;
    GM_setValue('rankNext', Date.now() + rand(300, 420) * 60000);
    try {
      const d = navDoc('/statistics/alliance', 300);                      // reitingo puslapis – ATIDAROMAS, kaip žmogus
      if (!d) { GM_setValue('rankNext', Date.now() + rand(8, 15) * 60000); return; }
      const out = parseAllyRank(d);
      if (out && out.aids.length) { jset('allyTop', { ts: Date.now(), n: ALLY_TOP_N(), aids: out.aids, tags: out.tags }); log('Aljansų reitingas: top', out.aids.length, out.tags.slice(0, 10).join(', ')); }
    } catch (e) { log('Aljansų reitingo klaida:', e && e.message); }
  }
  function parseAllyRank(d) {
    const rows = [...d.querySelectorAll('tr')].map(tr => {
      const a = tr.querySelector('a[href*="alliance"]'); if (!a) return null;
      const aid = +((a.getAttribute('href').match(/(?:\/alliance\/|[?&]id=)(\d+)/) || [])[1] || 0);
      const m = clean(tr.textContent || '').trim().match(/^(\d+)/);
      return { aid, rank: m ? +m[1] : 0, tag: tagNorm(a.textContent) };
    }).filter(r => r && r.aid && r.rank);
    const N = ALLY_TOP_N(), top = rows.filter(r => r.rank <= N);
    return { aids: top.map(r => r.aid), tags: top.map(r => r.tag) };
  }
  // ar aljanso narys apsaugotas (top N arba reitingas dar nežinomas)? false = galima žvalgyti
  const allyProtected = f => {
    const t = jget('allyTop', null);
    if (!t || !t.aids || !t.aids.length || Date.now() - t.ts > 48 * 3600000) return true;   // reitingo nežinom – saugiai nelieskim
    if (f.aid && t.aids.includes(+f.aid)) return true;
    const g = tagNorm(f.ally); return !!g && t.tags.includes(g);
  };
  const farmScore = f => (f.pop / (1 + f.dist / 10)) * (1 + Math.min(2, (f.flatH || 0) / 48)) * (f.allyFarm ? 1.5 : 1);   // ilgiau neauga / aljansiečiai jau plėšia → labiau tikėtina ferma
  // „Valymas“ su herojumi: herojus (jėga) – pagrindinė puolimo jėga; jo sveikatos nuostolis = tas pats procentas kaip kariams
  function heroPlan(def, avail, att) {
    const hAtt = GM_getValue('heroAttack', 0) || 0, health = GM_getValue('heroHealth', 0) || 0;
    if (hc().clear && heroAtHome() && !heroHold() && !advDue() && hAtt > 0 && health >= hc().oasisMin) {   // nuotykio eilė – herojus nuotykiui
      const p = eiForClear(def, avail, att, hAtt);
      if (p && health - p.loss >= hc().oasisKeep) return { ...p, hero: true };
    }
    return eiForClear(def, avail, att);
  }
  // v21.66: VALYMAS (taikinys su gynėjais) – LEGIONIERIAI (pigūs); EI skirti grobiui išnešti (juos siunčia įprastas plėšimas po valymo) ir į valymą pridedami TIK jei tai sumažina žuvusiųjų kainą.
  // Mišri armija: puolimas A = 40·L + 120·E; gynyba – pagal puolimo dalis (legionierius – pėstininkų, EI – raitelių gynybą); visi žūsta ta pačia dalimi f = x/(1+x), x = (D/A)^1,5.
  // Pelnas = min(resursai, 50·L + 100·(EI, likę grobio bangai)) − žuvusiųjų kaina. Grąžina { troops, L, E, deaths, lost, loot, v } arba null.
  // v21.67: karžygys – valymo pagrindas: jei namie, nepaskirtas nuotykiui ir sveikatos pakanka – eina kartu (puolimo jėga + patirtis); mažina kitų žūtis
  function heroClearAtt() {
    const hAtt = GM_getValue('heroAttack', 0) || 0, health = GM_getValue('heroHealth', 0) || 0;
    return (hc().clear && heroAtHome() && !heroHold() && !advDue() && hAtt > 0 && health >= hc().oasisMin) ? { att: hAtt, health } : null;
  }
  function clearMix(r, legAvail, eiAvail, hero) {
    if (!r || !(r.stock >= RAID_MIN_STOCK) || !(r.def > 0 || r.defInf > 0) || legAvail < INF_MIN) return null;
    const defI = r.defInf != null ? r.defInf : (r.def || 0), defC = r.def != null ? r.def : defI, vd = vdefOf(r);
    const plan = (L, E) => {
      const hA = hero ? hero.att : 0, A = LEG_ATTACK * L + EI_ATTACK * E + hA; if (!A) return null;
      const D = ((defI * LEG_ATTACK * L + defC * EI_ATTACK * E + Math.max(defI, defC) * hA) / A) * CLEAR_SAFETY + vd;   // karžygys – pagal stipresnę gynybą (atsargiai)
      if (A <= D) return null;
      const x = Math.pow(D / A, 1.5), f = x / (1 + x), dl = Math.round(L * f), de = Math.round(E * f), lost = f * (L * LEG_COST + E * EI_COST);   // tolydi kaina (be apvalinimo triukšmo) – palyginimams
      if (hero && hero.health - 100 * f < hc().oasisKeep) return null;                   // karžygiui sveikatos neužtektų
      const loot = Math.min(r.stock, LEG_CARRY * L + EI_CARRY * Math.max(0, eiAvail - E)), v = loot - lost;
      return { troops: { ...(L ? { t1: L } : {}), ...(E ? { t5: E } : {}), ...(hero ? { t11: 1 } : {}) }, L, E, hero: !!hero, deaths: dl + de, lost: Math.round(lost), lostC: lost, loot, v };
    };
    const stepL = Math.max(1, Math.floor(Math.min(legAvail, INF_CLEAR_MAX) / 80)), stepE = Math.max(1, Math.floor(Math.min(eiAvail, CLEAR_MAX_EI * 3) / 40));
    let best0 = null, best = null;
    const Ls = []; for (let L = INF_MIN; L <= Math.min(legAvail, INF_CLEAR_MAX); L += stepL) Ls.push(L); Ls.push(Math.min(legAvail, INF_CLEAR_MAX));
    for (const L of Ls) {
      const a = plan(L, 0); if (a && a.v > 0 && (!best0 || a.lostC < best0.lostC - 1e-9 || (Math.abs(a.lostC - best0.lostC) <= 1e-9 && L < best0.L))) best0 = a;
      for (let E = stepE; E <= Math.min(eiAvail, CLEAR_MAX_EI * 3); E += stepE) {
        const b = plan(L, E); if (b && b.v > 0 && (!best || b.lostC < best.lostC)) best = b;
      }
    }
    if (!best0) return best;                                           // vien legionierių neužtenka – EI padeda
    return best && best.lostC < 0.9 * best0.lostC ? best : best0;       // EI pridedami tik jei žuvusiųjų kaina mažesnė bent 10 % (EI reikalingi grobiui)
  }
  const INF_CLEAR_MAX = 1500;        // valymui – legionierių riba (INF_MAX=300 taikoma paprastiems pėstininkų reidams)
  const scoutsOut = () => jget('scoutsOutList', []).filter(o => o.until > Date.now()).reduce((a, o) => a + o.n, 0);
  // Į šį kaimą žinomas artėjantis puolimas (bet kada) – gynėjai (legionieriai, pretorionai) niekur nesiunčiami, laukia ir gina
  const defRaidOn = () => GM_getValue('defRaid', true);                   // mygtukas „Gynėjai reiduose“
  const defHome = () => underAttack() || !defRaidOn();                    // gynėjai (legionieriai, pretorionai) lieka namie
  function underAttack() {
    if (isFinite(attackInMin())) return true;
    const t = (jget('incoming', {}) || {})[DID];
    return !!(t && t > Date.now() - 5 * 60000);
  }
  // „KARŠTAS“ TAIKINYS: AKTYVUS žaidėjo kaimas (ne ferma), kurį ką tik sėkmingai išplėšė aljansiečiai ar mes patys (taip pat rankiniu būdu), be gynėjų ir su dideliu grobiu.
  // Tokio kaimo žvalgyti nereikia – ataskaita jau parodė, kad gynėjų nėra: pulti iš karto, net toliau nei ACTIVE_MAX_DIST (iki RAID_MAX_DIST) ir net jei kaimas aljanse.
  // Tikėtinas likutis: pilnu maišu grįžus (mūsų/rankinis reidas) – 1,5 × maišo talpa, kitaip – tiek, kiek parnešta. Praėjus HOT_H val. – nebelaikomas.
  const HOT_H = 4, HOT_MIN_LOOT = 3000, HOT_MAX_EI = 300;                // karštam taikiniui galima siųsti ir daugiau nei CLEAR_MAX_EI (kad išneštų viską)
  function hotStock(rc, now) {
    if (!rc) return null;
    let best = null;
    if (rc.lastRaidTs && now - rc.lastRaidTs < HOT_H * 3600000 && rc.lastDefU === 0 && (rc.lastLoot || 0) >= HOT_MIN_LOOT && (rc.last || 0) <= rc.lastRaidTs + 60000)
      best = rc.lastCap && rc.lastLoot >= 0.95 * rc.lastCap ? Math.round(rc.lastCap * 1.5) : rc.lastLoot;   // pilnas maišas – tikimės dar daugiau (×1,5), kitaip – tiek pat
    const a = rc.ally;
    if (a && a.units === 0 && (a.loot || 0) >= HOT_MIN_LOOT && now - a.ts < HOT_H * 3600000 && (rc.last || 0) < a.ts) best = Math.max(best || 0, Math.round(a.loot * 1.5));   // aljansiečių maišo talpos nežinom – tikimės iki ×1,5
    return best;
  }
  function raidChore() {
    if (!MILITARY_ROLES.includes(ROLE) || !raidVilOn()) return false;
    if (/naujoko apsaug|beginner.?s protection/i.test(document.body.innerText)) { GM_setValue('raidNoTargetTs', Date.now()); return false; }   // apsaugoje žaidėjų pulti negalima
    if (!RAIDS || Date.now() < (vget('raidNext', 0) || 0)) return false;
    const ei = homeTroops(RE_EI), sc = homeTroops(RE_LEG);
    const imp = homeTroops(/(?:Imperion\S*|Imperian\S*)/), leg = defHome() ? 0 : homeTroops(/Legionier\S*|Legionnaire\S*/);   // puolimas artėja – legionieriai lieka ginti
    const inf = imp + leg;
    // EI skaičius namie kiekviename kariniame kaime (kad pėstininkų kaimas žinotų, ar EI kaimas gali pulti tą patį taikinį greičiau)
    { const xy0 = vget('xy', null), he = jget('homeEI', {}); he[DID] = { ts: Date.now(), ei, own: (((jget('troopCnts', {})[DID] || {}).c) || {}).t5 || 0, x: xy0 ? xy0.x : null, y: xy0 ? xy0.y : null }; jset('homeEI', he); }
    if (ei < RAID_MIN_EI && !sc && inf < INF_MIN) return false;
    vset('raidNext', Date.now() + rand(...RAID_EVERY) * 60000);
    const rNote = t => GM_setValue('raidNote', `${hhmm(Date.now())} ${ownVillageName()}: ${t}`);
    const v = vget('xy', null); if (!v) return false;
    const farms = jget('farms', {}), raids = jget('raids', {});
    const now = Date.now();
    // EI (raiteliai) – greiti, todėl žaidėjų kaimus pirmiausia plėšia EI kaimas (HAMMER). Šis kaimas be EI pėstininkų (legionierių/imperionų) į taikinį NESIUNČIA,
    // jei kitas karinis kaimas ≤ EI_RAID_MAX_DIST nuo taikinio dabar turi ≥ RAID_MIN_EI EI namie (duomenys ≤ 25 min.) – kitaip legionieriai „pasiima“ taikinį ir EI belieka laukti
    const eiElsewhere = Object.entries(jget('homeEI', {})).filter(([d, x]) => d !== DID && x && now - x.ts < 25 * 60000 && x.ei >= RAID_MIN_EI && x.x != null).map(([, x]) => x);
    // ŽVALGAI greiti (kaip EI): kaimas be EI žvalgo iki EI_RAID_MAX_DIST, jei kuris nors kaimas (ar šis) turi ≥ RAID_MIN_EI EI ir tas taikinys jo siekiamybėje – plėšti pėstininkais toliau nei RAID_MAX_DIST VIS TIEK nesiunčiam
    const eiVillages = Object.values(jget('homeEI', {})).filter(x => x && x.x != null && now - x.ts < 12 * 3600000 && Math.max(x.ei || 0, x.own || 0) >= RAID_MIN_EI);
    const scoutFar = f => sc > 0 && eiVillages.some(x => Math.hypot(f.x - x.x, f.y - x.y) <= EI_RAID_MAX_DIST);
    const cands = Object.values(farms).map(f => ({ ...f, ...farmStatus(f), dist: Math.hypot(f.x - v.x, f.y - v.y), pop: (f.hist[f.hist.length - 1] || [0, 0])[1] }))
      .map(f => ({ ...f, active: !(f.st === 'NEAKTYVUS' || f.st === 'galbūt neaktyvus' || (f.allyFarm && now - f.allyFarm < 48 * 3600000) || (RAID_NATARS && isNatar(f))) }))
      .map(f => ({ ...f, hot: hotStock(raids[f.x + '|' + f.y], now) }))
      .filter(f => !(tagNorm(f.ally) && allyProtected(f) && !(f.allyFarm && now - f.allyFarm < 72 * 3600000) && !f.hot))   // ALJANSO narys – aktyvus: nežvalgom ir nepuolam, nebent mūsų aljansas jį sėkmingai plėšia (ar „karštas“ taikinys)
      .filter(f => (!f.active || f.hot || (ACTIVE_RAID && f.dist <= ACTIVE_MAX_DIST)) && !plBlocked(f, now) && f.pop >= RAID_MIN_POP && (ei >= RAID_MIN_EI || f.dist <= (f.dist <= EI_RAID_MAX_DIST && scoutFar(f) ? EI_RAID_MAX_DIST : RAID_MAX_DIST)) &&   /* v22.97: EI – be atstumo ribos; be EI (legionieriai) – ribos lieka */ !/WW Village/i.test(f.name || ''))   // natarų kaimai – papildomas šaltinis; AKTYVŪS – tik arti ir tik be gynėjų; Pasaulio stebuklo kaimų – NE
      .map(f => ({ ...f, noInf: ei < RAID_MIN_EI && eiElsewhere.some(x => Math.hypot(f.x - x.x, f.y - x.y) <= EI_RAID_MAX_DIST) }))
      .filter(f => !isMyAlly(f))                                                                    // savo aljanso ir tavo „nepulti“ sąrašo – NIEKADA
      .filter(f => { const r = raids[f.x + '|' + f.y] || {}; const deathHold = r.scoutDead && now < (r.deadUntil || 0) && !(r.deadActive && playerStill(r, now)), otherBlock = r.block > now && r.block !== r.deadUntil; return !scoutBarred(r, f, now) && !crannyBarred(r, f) && !deathHold && !otherBlock && (now - (r.last || 0) > (40 + f.dist * 4) * 60000 || (r.scouted && r.scouted === r.last && stockFreshFor(r, f, now))); })   // ką tik žvalgytą (ataskaita gauta) – pulti iškart
      // tikimybė, kad ferma: NEAKTYVUS pirmiau; tada kuo ilgiau neauga ir kuo didesnis/arčiau
      .sort((a, b) => ((b.st === 'NEAKTYVUS' || isNatar(b)) - (a.st === 'NEAKTYVUS' || isNatar(a))) || (farmScore(b) - farmScore(a)));
    // pirmas taikinys, kuriam galima ką nors daryti (žvalgyti ar pulti); kurių žvalgybos ataskaitos laukiam – praleidžiam
    let f = null, r = null, troops = null, infP = null;
    // AKTYVUS žaidėjas: pulti tik pagal šviežią (≤ ACTIVE_FRESH_H) žvalgybą, kurioje NĖRA gynėjų
    const activeOk = (c, rc) => !c.active || (rc.scoutRes === 1 && (rc.def === 0 || rc.defUnits === 0) && now - (rc.defTs || 0) < ACTIVE_FRESH_H * 3600000 && now - (rc.stockTs || 0) < ACTIVE_FRESH_H * 3600000);
    let best1 = null;
    // 1) PIRMIAU PULTI: taikinys su šviežia žvalgyba, kurį apsimoka plėšti (anksčiau žvalgai eilėje visada būdavo pirmesni – žvalgyti, bet nepulti)
    // „AKLAS“ reidas: per paskutines SCOUT_EVERY_H val. žvalgyba rodė 0 gynėjų – nebežvalgom, siunčiam pagal paskutinį grobį
    // (pilnas maišas → kitą kartą 1,5× daugiau; ne pilnas → tiek, kiek parnešė); pirmą kartą – pagal žvalgybos resursus
    const blindStock = (c, rc) => {
      if (c.hot) return c.hot;                                             // karštas taikinys (aktyvus, be gynėjų, didelis grobis) – žr. hotStock
      if (c.active) return null;
      return blindEst(c, rc, now);                                         // žr. blindEst: žvalgybos nebereikia, kol kaimas žinomas be gynėjų (SCOUT_RECHECK_H)
    };
    for (const c of cands) {
      const rc = raids[c.x + '|' + c.y] || { good: 0, bad: 0 };
      const fresh = stockFreshFor(rc, c, now) && activeOk(c, rc);
      if (fresh && isNatar(c) && !(rc.scoutRes === 1 && now - (rc.defTs || 0) < NATAR_SCOUT_H * 3600000)) continue;
      const E = fresh ? rc.stock : blindStock(c, rc);
      if (E == null || E < RAID_MIN_STOCK) continue;
      const rr = { ...rc, stock: E, ...(!fresh && c.hot ? { def: 0 } : {}) };            // karštas: gynėjų nėra (naujausia ataskaita)
      const ep = ei >= RAID_MIN_EI && (!(rc.def > 0) || c.active || !fresh) ? eiRaidPlan(rr, ei, !fresh && c.hot ? HOT_MAX_EI : (fresh && rc.scoutRes === 1 && !(rc.def > 0) && !(rc.defUnits > 0) ? Math.max(ei, eiCap(rr)) : eiCap(rr))) : null;   // v23.14: šviežiai be gynėjų – iki visų EI   // EI – tik be gynėjų (kitaip – „numušimas“ žemiau)
      const ip = c.dist <= INF_MAX_DIST && !isNatar(c) && !c.noInf ? infPlan(rr, imp, leg) : null;
      const cm = rc.def > 0 && fresh && !c.active && !c.noInf && c.dist <= INF_MAX_DIST ? (() => { const hh = heroClearAtt(); return (hh && clearMix(rr, leg, ei, hh)) || clearMix(rr, leg, ei, null); })() : null;      // valymas legionieriais (+EI, jei sumažina žuvusiųjų kainą)
      const cmP = cm ? { troops: cm.troops, n: cm.L + cm.E, loot: cm.loot, deaths: cm.deaths, v: cm.v, clear: true, lost: cm.lost } : null;
      let pick = ip && (!ep || ip.v > ep.v) ? ip : ep ? { troops: { t5: ep.n }, n: ep.n, loot: ep.loot, deaths: ep.deaths, v: ep.v } : null;
      if (cmP && (!pick || cmP.v > pick.v || rc.def > 0)) pick = cmP;       // yra gynėjų – valymas legionieriais pirmiau už EI „numušimą“
      if (!pick) continue;
      const score = pick.v / (1 + c.dist / 10);                            // naudingiausias (grobis − žuvusieji), arčiau – geriau
      if (!best1 || score > best1.score) best1 = { c, rc, ip: { ...pick, blind: !fresh, est: E }, score };
    }
    if (best1) { f = best1.c; r = best1.rc; infP = best1.ip; }
    // 2) ŽVALGYTI / kiti atvejai (kaip anksčiau)
    const candsB = cands.slice().sort((a, b) => (((raids[a.x + '|' + a.y] || {}).scouted ? 1 : 0) - ((raids[b.x + '|' + b.y] || {}).scouted ? 1 : 0)));   // NAUJI (dar nežvalgyti) – pirmiau
    if (!f) for (const c of candsB) {
      const rc = raids[c.x + '|' + c.y] || { good: 0, bad: 0 };
      if (c.active) {                                                     // aktyvus – tik žvalgas (kas ACTIVE_SCOUT_H val.), puolama tik per 1) žingsnį
        if (sc > 0 && now - (rc.scouted || 0) > ACTIVE_SCOUT_H * 3600000) { f = c; r = rc; troops = { t4: 1 }; r.scouted = now; break; }
        continue;
      }
      // natarų kariai kaupiasi (kaip gyvūnai oazėse) – žvalgyba sensta greitai: prieš kiekvieną puolimą – šviežia (≤ NATAR_SCOUT_H)
      const freshMs = (isNatar(c) ? NATAR_SCOUT_H : 24) * 3600000;
      const allyFresh = rc.ally && rc.ally.def !== null && now - rc.ally.ts < Math.min(12 * 3600000, freshMs);   // aljansiečių ataskaita – žvalgas nereikalingas
      // žvalgom: dar nežvalgytą; žinomą be gynėjų – tik po SCOUT_RECHECK_H val. (ar jei plėšimo ataskaitoje atsirado gynėjų, bet ne dažniau nei kas 3 val.); su gynėjais – kas SCOUT_EVERY_H
      const recheckMs = (clearKnown(rc, now) || (rc.scoutRes === 1 && (rc.defUnits === 0 || rc.def === 0)) ? SCOUT_RECHECK_H : SCOUT_EVERY_H) * 3600000;
      const defSeen = (rc.lastDefU || 0) > 0 && (rc.lastRaidTs || 0) > (rc.scouted || 0) && now - (rc.scouted || 0) > 3 * 3600000;
      if (!allyFresh && sc > 0 && !isNatar(c) && (!rc.scouted || now - rc.scouted > recheckMs || defSeen)) { f = c; r = rc; troops = { t4: 1 }; r.scouted = now; break; }
      if (!allyFresh && sc > 0 && isNatar(c) && now - (rc.scouted || 0) > ((rc.stock || 0) >= RICH_STOCK ? NATAR_SCOUT_H : SCOUT_EVERY_H) * 3600000) { f = c; r = rc; troops = { t4: 1 }; r.scouted = now; break; }   // natarai – kaip anksčiau   // žvalgas – to paties kaimo ne dažniau kaip kas 24 val.   // žvalgas: kas 6 val. ir po kiekvieno puolimo (resursų likutis)
      if ((ei >= RAID_MIN_EI || inf >= INF_MIN) && !allyFresh && !stockFreshFor(rc, c, now)) continue;   // be šviežių resursų žinių – nesiunčiam
      if (stockFreshFor(rc, c, now)) {                                                              // žinomi resursai: EI ar pėstininkai – kas duoda daugiau naudos
        const ep = ei >= RAID_MIN_EI ? eiRaidPlan(rc, ei) : null;
        const ip = c.dist <= INF_MAX_DIST && !isNatar(c) && !c.noInf ? infPlan(rc, imp, leg) : null;
        if (ip && (!ep || ip.v > ep.v)) { f = c; r = rc; infP = ip; break; }                         // pigūs legionieriai – mažesnis nuostolis
      }
      if (stockFreshFor(rc, c, now) && !(ei >= RAID_MIN_EI && worthRaid(rc, ei))) {                // EI neapsimoka (ar per mažai), pėstininkų irgi
        const need = eiNeedFor(rc), owned = (((jget('troopCnts', {})[DID] || {}).c) || {}).t5 || ei;
        if (need && need <= owned) {                                                                  // apsimokėtų, jei EI susikaups – laikom juos namie
          const h = jget('eiHold', {}), cur = h[DID];
          if (!cur || cur.until < now || need < cur.n) { h[DID] = { n: need, k: c.x + '|' + c.y, until: now + 45 * 60000 }; jset('eiHold', h); log(`EI kaupimas: ${c.x}|${c.y} turi ${rc.stock} resursų – reikia ${need} EI (namie ${ei}), į oazes EI nesiunčiu`); }
        }
        continue;
      }
      if (isNatar(c) && !allyFresh && !(rc.scoutRes === 1 && now - (rc.defTs || 0) < freshMs)) continue;   // natarai – be šviežios žvalgybos NEpuolam
      if (rc.scouted && rc.scoutRes === undefined && now - rc.scouted < 90 * 60000) continue;      // laukiam žvalgybos
      if (ei >= RAID_MIN_EI || (inf >= INF_MIN && c.dist <= INF_MAX_DIST && !c.noInf)) { f = c; r = rc; break; }
    }
    // nėra ką daryti DABAR (taikinių nėra arba laukiam žvalgybos) – EI gali eiti į tolimesnes tuščias oazes
    if (!f) { GM_setValue('raidNoTargetTs', Date.now()); rNote(cands.length ? `taikinių ${cands.length}, laukiu žvalgybos / blokuoti (EI ${ei})` : `taikinių nėra (EI ${ei})`); return false; }
    GM_setValue('raidNoTargetTs', 0);
    const k = f.x + '|' + f.y;
    if (troops) {                                                       // žvalgas: įsiminti, kol grįš (kad nebūtų treniruojami papildomi)
      const out = jget('scoutsOutList', []).filter(o => o.until > now);
      out.push({ n: 1, until: now + (2 * f.dist / (16 * TROOP_SPEED)) * 3600000 + 10 * 60000 });
      jset('scoutsOutList', out);
      GM_setValue('repNext', Math.min(GM_getValue('repNext', 0) || 0, now + (f.dist / (16 * TROOP_SPEED)) * 3600000 + 90000));   // ataskaitas perskaityti netrukus po žvalgo atvykimo (ne po 10–20 min.)
    }
    else if (infP) {                                                      // pėstininkai pagal žvalgybos resursus (EI neapsimokėjo)
      troops = infP.troops;
      if (infP.clear) { r.clear = true; log(`Taikinys ${k}: VALYMAS – gynyba ~${r.def}/${r.defInf}, resursų ${r.stock} → siunčiu ${troops.t1 || 0} legion.${troops.t11 ? ' + karžygys' : ''}${troops.t5 ? ' + ' + troops.t5 + ' EI (sumažina žuvusiųjų kainą)' : ''}, žus ~${infP.deaths} (~${infP.lost}), grobis ~${infP.loot}; EI plėš po valymo`); }
      else log(`Taikinys ${k}: ${infP.blind ? `be naujos žvalgybos, tikėtina ~${infP.est}` : `resursų ${r.stock}`} → siunčiu ${Object.entries(troops).map(([u, n]) => n + (u === 't1' ? ' legion.' : u === 't5' ? ' EI' : ' imperion.')).join(', ')}, grobis ~${infP.loot}, žus ~${infP.deaths}`);
    }
    else if (ei >= RAID_MIN_EI && worthRaid(r, ei)) {
      if (!r.scouted && !(r.ally && r.ally.def !== null) && SCOUT_FIRST) { return false; }   // be žvalgybos (savo ar aljanso) nepuolam
      const stockFresh = r.stock !== undefined && r.stockV === 2 && now - (r.stockTs || 0) < (isNatar(f) ? NATAR_SCOUT_H : 6) * 3600000;
      if (stockFresh && r.stock < RAID_MIN_STOCK && !r.clear) { r.block = now + 90 * 60000; raids[k] = r; jset('raids', raids); log(`Taikinys ${k}: resursų tik ${r.stock} – neapsimoka, pauzė 90 min`); return false; }
      const need = stockFresh ? Math.max(Math.ceil(r.stock * STOCK_MARGIN / EI_CARRY), (eiRaidPlan(r, ei) || {}).n || 0) : 0;   // išneštų viską IR žūtų kuo mažiau (didesnė grupė)
      // v23.14: šviežia žvalgyba be gynėjų – siunčiam tiek EI, kiek reikia VISAM grobiui (iki visų namie), ne daugiausia RICH_MAX_EI (gyvai: natarai 76|3 – 1,27 mln. be gynėjų)
      const zeroDef = !!need && r.scoutRes === 1 && !(r.def > 0) && !(r.defUnits > 0) && now - (r.defTs || 0) < (isNatar(f) ? NATAR_SCOUT_H : 6) * 3600000;
      const base = zeroDef ? Math.max(RAID_MIN_EI, need) : Math.min(need ? eiCap(r) : RAID_MAX_EI, Math.max(RAID_MIN_EI, need || Math.ceil(f.pop / 25)));
      if (zeroDef && need > eiCap(r)) log(`Taikinys ${k}: be gynėjų, grobio ${r.stock} → siunčiu ${Math.min(ei, need)} EI (visam grobiui reikia ${need})`);
      if (r.def > 0 && now - (r.defTs || 0) < (isNatar(f) ? NATAR_SCOUT_H : 24) * 3600000) {
        // žinoma gynyba iš žvalgybos: mažiausias EI kiekis, kuris laimi be (ar beveik be) nuostolių; neužtenka – laukiam daugiau EI
        let plan = heroPlan(r.def, Math.min(ei, eiCap(r)), EI_ATTACK);
        if (!plan && stockFresh && r.stock >= RICH_STOCK) { const rp = eiRaidPlan(r, ei); if (rp) plan = { n: rp.n, deaths: rp.deaths, rich: true }; }   // turtingas: žuvusių bus daugiau nei 3, bet grobis juos atperka (pelnas apskaičiuotas)
        if (!plan) { r.block = now + 3 * 3600000; raids[k] = r; jset('raids', raids); log(`Taikinys ${k}: gynyba ~${r.def}, EI per mažai (${ei}) – palauksiu`); return false; }
        if (need > plan.n) plan.n = Math.min(ei, need, eiCap(r));
        troops = { t5: plan.n, ...(plan.hero ? { t11: 1 } : {}) }; r.clear = true;
        log(`Taikinys ${k}: gynyba ~${r.def}${need ? `, resursų ${r.stock}` : ''} → siunčiu ${plan.n} EI${plan.hero ? ' + herojų' : ''} (prognozė žus ${plan.deaths})`);
      } else troops = { t5: Math.min(ei, need ? base : r.clear ? Math.min(CLEAR_MAX_EI, base * 2) : base) };   // gynyba nežinoma
    }
    else if (inf >= INF_MIN && f.dist <= INF_MAX_DIST && !f.noInf) {
      // PĖSTININKAI (kol EI neužtenka): pirmiausia Imperionai (puolimas 70), tada legionieriai (40); neša po 50
      if (!r.scouted && !(r.ally && r.ally.def !== null) && SCOUT_FIRST) { return false; }
      const base = Math.min(INF_MAX, Math.max(INF_MIN, Math.ceil(f.pop / 12)));
      const pickInf = n => { const a = Math.min(imp, n); return { t3: a, t1: Math.min(leg, n - a) }; };
      if (r.defInf > 0 && now - (r.defTs || 0) < 24 * 3600000) {
        const att = imp >= inf / 2 ? 70 : 40;                              // apytiksliai – pagal vyraujantį vienetą
        const plan = heroPlan(r.defInf, Math.min(inf, INF_MAX), att);
        if (!plan) { r.block = now + 3 * 3600000; raids[k] = r; jset('raids', raids); log(`Taikinys ${k}: gynyba prieš pėstininkus ~${r.defInf}, pėstininkų per mažai (${inf})`); return false; }
        troops = { ...pickInf(plan.n), ...(plan.hero ? { t11: 1 } : {}) }; r.clear = true;
        log(`Taikinys ${k}: gynyba ~${r.defInf} → siunčiu ${plan.n} pėstininkų (prognozė žus ${plan.deaths})`);
      } else troops = pickInf(Math.min(inf, base));
      for (const u in troops) if (!troops[u]) delete troops[u];
    }
    else return false;
    r.last = now; raids[k] = r; jset('raids', raids);
    if (troops.t5 || troops.t3 || troops.t1) { GM_setValue('raidEiTs', now); const h = jget('eiHold', {}); if (h[DID]) { delete h[DID]; jset('eiHold', h); } }                      // paskutinis tikras puolimas į fermą (ne žvalgas)
    vset('raidNext', Date.now() + rand(1, 3) * 60000);                  // veiksmas atliktas – kitas taikinys netrukus (EI neturi stovėti)
    rNote(`${troops.t4 && Object.keys(troops).length === 1 ? 'žvalgas' : 'plėšimas'} → ${k}${isNatar(f) ? ' (natarai)' : ''}, liko taikinių ${cands.length - 1}`);
    jset('raidTarget', { x: f.x, y: f.y, troops, name: f.name, player: f.player, attack: !!(r.clear && (troops.t5 || troops.t3 || troops.t1)) });
    startChore('raidSend', `/build.php?gid=16&tt=2&x=${f.x}&y=${f.y}`);
    return true;
  }
  // ---- Tuščių (be gyvūnų) laisvų oazių plėšimas kariais: oazė kaupia resursus, gynėjų nėra – nuostolių nėra ----
  // Kol žaidėjų fermų nėra (apsauga / nėra taikinių) – EI plėšia TOLIMESNES tuščias oazes (už legionierių zonos), po 2
  function eiIdleOasisChore() {
    if (!MILITARY_ROLES.includes(ROLE) || !raidOasOn() || !emptyOn() || !EI_IDLE_OASES || Date.now() < (vget('eiOaNext', 0) || 0)) return false;
    if (attackInMin() < 30) return false;
    // žaidėjų fermos yra – EI joms; bet jei EI jau ≥ 12 min. nieko nesiunčiam į fermas (taikiniai tik žvalgomi / neapsimoka) – EI eina į oazes
    if (Date.now() - (GM_getValue('raidNoTargetTs', 0) || 0) > 30 * 60000 && Date.now() - (GM_getValue('raidEiTs', 0) || 0) < 12 * 60000) return false;
    const ei = homeTroops(RE_EI);
    if (ei < EI_MIN_SEND) return false;
    { const h = eiHoldNow(); if (h && ei < h.n + EO_MIN_TROOPS) { setStatus(`EI kaupiami reidui į ${h.k}: ${ei}/${h.n}`); return false; } }
    vset('eiOaNext', Date.now() + rand(4, 8) * 60000);
    const v = villageXY(); if (!v) return false;
    jset('eoTroops', { leg: 0, ei, far: true, armyLeg: defHome() ? 0 : homeTroops(/Legionier\S*|Legionnaire\S*/), imp: homeTroops(/(?:Imperion\S*|Imperian\S*)/) });
    startChore('eoScan', `/karte.php?x=${v.x}&y=${v.y}`);
    return true;
  }
  // ---- LEGIONIERIŲ (ir imperionų) ARMIJA į oazes SU GYVŪNAIS, be herojaus ir be EI: tuščių oazių mažai (gyvūnai atsiranda greitai),
  //      o šimtai legionierių stovėjo namie, nes ši paieška anksčiau vykdavo tik kai namie buvo EI ----
  const HERO_IN_ARMY = true;         // herojus eina kartu su pėstininkų armija į oazes su gyvūnais (patirtis už nukautus gyvūnus; sveikatos ribos – karžygio nustatymuose)
  const LEG_ARMY_MIN = 30;           // tiek pėstininkų namie – verta ieškoti oazės su gyvūnais
  const maxLeft = (tr, n) => (tr.imp || 0) + (tr.armyLeg || 0) - n;
  // EILĖ: 1) pirma išplėšiamos tuščios oazės (artimiausios pirmiau); 2) tik kai tuščių nebėra kur siųsti (eoIdleTs ≤ 25 min.) – legionieriai ima valyti gyvūnus (≤1 val. kelio)
  const emptyRaidIdle = () => !EMPTY_OASIS_RAID || !emptyOn() || (Date.now() - (vget('eoIdleTs', 0) || 0)) < 25 * 60000;
  function legArmyChore() {
    if (!MILITARY_ROLES.includes(ROLE) || !raidOasOn() || !OASIS_ARMY || Date.now() < (vget('legArmyNext', 0) || 0)) return false;
    if (attackInMin() < 30 || defHome()) return false;
    const imp = homeTroops(/(?:Imperion\S*|Imperian\S*)/), leg = emptyRaidIdle() ? homeTroops(/Legionier\S*|Legionnaire\S*/) : 0;   // legionieriai gyvūnams – tik kai tuščios oazės jau išplėštos
    if (leg + imp < LEG_ARMY_MIN) return false;
    vset('legArmyNext', Date.now() + rand(10, 18) * 60000);
    const v = villageXY(); if (!v) return false;
    jset('eoTroops', { leg: 0, ei: 0, legArmy: true, armyLeg: leg, imp });
    startChore('eoScan', `/karte.php?x=${v.x}&y=${v.y}`);
    return true;
  }
  function emptyOasisChore() {                                   // sinchroninis: tik nusprendžia ir nueina į žemėlapį
    if (!MILITARY_ROLES.includes(ROLE) || !raidOasOn()) return false;
    if (!EMPTY_OASIS_RAID || Date.now() < (vget('eoNext', 0) || 0)) return false;
    if (attackInMin() < 30) return false;
    const leg = defHome() || !emptyOn() ? 0 : homeTroops(/Legionier|Legionnaire/), ei0 = homeTroops(RE_EI);   // (tuščių oazių reidai išjungti – legionieriai tik gyvūnams)  puolimas artėja – legionieriai lieka ginti
    const hold = eiHoldNow(), ei = hold && ei0 < hold.n + EO_MIN_TROOPS ? 0 : ei0;     // kaupiami reidui – EI į oazes nesiunčiami
    if (ei < EI_MIN_SMALL && leg < legSmall()) return false;
    vset('eoNext', Date.now() + rand(...EO_EVERY) * 60000);
    const v = villageXY(); if (!v) return false;
    jset('eoTroops', { leg, ei, armyLeg: leg, imp: homeTroops(/(?:Imperion\S*|Imperian\S*)/), sc: homeTroops(RE_LEG) });
    startChore('eoScan', `/karte.php?x=${v.x}&y=${v.y}`);
    return true;
  }
  // Paskutinio plėšimo grobis pagal oazę iš puolimo ataskaitų sąrašo (2 puslapiai): { "x|y": { got, cap } }
  // „šiandien, 15:06“ / „vakar, 23:10“ → laikas (ms); kitaip 0
  // Žaidime rodomi laikai („šiandien, 15:06“, „15:06:10“) yra ŽAIDIMO paskyros laiko juostoje – ją imam iš žaidimo antraštės „(UTC +02:00)“, o ne iš įrenginio
  let gameOff = null;
  function gameOffsetMin() {
    if (gameOff !== null) return gameOff;
    try {
      const m = (document.body.innerText || '').match(/\(UTC\s*([+-])\s*(\d{1,2})(?::(\d{2}))?\)/);
      if (m) { gameOff = (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + (+m[3] || 0)); GM_setValue('gameOffMin', gameOff); return gameOff; }
    } catch (e) {}
    const c = GM_getValue('gameOffMin', null);
    gameOff = c === null ? -new Date().getTimezoneOffset() : c;
    return gameOff;
  }
  function gameTs(h, mi, sec, daysBack) {
    const off = gameOffsetMin() * 60000, g = new Date(Date.now() + off);                  // „žaidimo sienos laikrodis“ (UTC laukais)
    return Date.UTC(g.getUTCFullYear(), g.getUTCMonth(), g.getUTCDate() - (daysBack || 0), h, mi, sec || 0) - off;
  }
  function reportTs(t) {
    const m = t.match(/(šiandien|vakar|today|yesterday),?\s*(\d{1,2}):(\d{2})/i); if (!m) return 0;
    return gameTs(+m[2], +m[3], 0, /vakar|yesterday/i.test(m[1]) ? 1 : 0);
  }
  // Ataskaitų sąrašo skaitymas – INKREMENTINIS ir ATMINTIS NUOLATINĖ (v21.09): anksčiau buvo skaitomi tik 2 puslapiai (~20 naujausių ataskaitų) ir niekur nesaugomi –
  // per reidų seriją senesnių oazių grobis „pamirštavo“ ir grupės dydis grįždavo į pradinį. Dabar kiekviena ataskaita sudedama į oaLootDB (po 4 naujausias kiekvienai oazei),
  // o gilesni puslapiai (3–6) skaitomi TIK kol sąrašas dar rodo ataskaitas, naujesnes už paskutinį sinchronizavimą.
  const OA_DB_MAX = 700, OA_PAGES_MAX = 6, OA_PAGES_FIRST = 4;
  async function lastOasisLoot() {
    const cached = jget('oaLootCache', null);
    if (cached && Date.now() - cached.ts < 5 * 60000) return cached.m;             // ne dažniau kaip kas 5 min.
    const db = jget('oaLootDB', {}), sync0 = GM_getValue('oaLootSync', 0) || 0;
    let miss = false, newest = 0, complete = true, pagesRead = 0, added = 0;
    try {
      for (let p = 1; p <= OA_PAGES_MAX; p++) {
        const d = navDoc('/report/offensive?page=' + p, 30);              // puolimų ataskaitų sąrašas – ATIDAROMAS (kaip žmogus; laukiantys puslapiai aplankomi darbų cikle)
        if (!d) { if (p <= 2) miss = true; else complete = false; break; }   // 1–2 puslapiai privalomi, gilesni – papildomi (kitą kartą)
        pagesRead = p;
        let oldest = Infinity, rows = 0;
        for (const tr of d.querySelectorAll('table tbody tr')) {
          const t = tr.innerText.replace(/[‪-‮]/g, '').replace(/[−–]/g, '-');
          const ts = reportTs(t); rows++;
          if (ts > 0) { oldest = Math.min(oldest, ts); newest = Math.max(newest, ts); }
          if (!/oaz/i.test(t)) continue;
          const m = t.match(/\((-?\d+)\|(-?\d+)\)/); const c = tr.querySelector('[class*=carry]');
          const cm = c && (c.getAttribute('alt') || c.getAttribute('title') || '').match(/(\d+)\s*\/\s*(\d+)/);
          if (!m || !cm) continue;
          const k = (+m[1]) + '|' + (+m[2]);
          const ic = tr.querySelector('[class*=iReport]'), lm = ic && (ic.getAttribute('class') || '').match(/iReport(\d)/);   // iReport1 – be nuostolių, 2 – su nuostoliais, 3 – pralaimėta
          const rec = { got: +cm[1], cap: +cm[2], ts, lost: lm ? +lm[1] >= 2 : undefined };
          const arr = db[k] = db[k] || [];
          if (!arr.some(x => x.ts === rec.ts && x.got === rec.got)) { arr.push(rec); added++; if (rec.lost === false && ts) { const sT = sentBefore(k, ts); if (sT) regrowAdd(100, (ts - sT) / 3600000 + EV_TILE_AGE_H); } }   // be nuostolių: gynyba < ~100
        }
        if (!rows) break;                                                  // tuščias puslapis – daugiau nėra
        // toliau (gilesnis puslapis) – tik jei šis puslapis dar siekia ataskaitas, naujesnes už paskutinį sinchronizavimą (arba pirmas kartas)
        const deeper = sync0 ? (oldest !== Infinity && oldest > sync0 - 10 * 60000) : p < OA_PAGES_FIRST;
        if (p >= 2 && !deeper) break;
      }
    } catch (e) {}
    if (miss && cached) return cached.m;                                   // sąrašas dar neatidarytas – senesnė žinia geriau nei jokios
    const out = {}, now = Date.now();
    for (const k of Object.keys(db)) {
      db[k] = db[k].sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 4);
      if (db[k][0]) out[k] = db[k][0];
    }
    const keys = Object.keys(db);
    if (keys.length > OA_DB_MAX) keys.sort((a, b) => ((db[b][0] || {}).ts || 0) - ((db[a][0] || {}).ts || 0)).slice(OA_DB_MAX).forEach(k => { delete db[k]; delete out[k]; });
    if (!miss) {
      jset('oaLootDB', db);
      if (complete && newest) GM_setValue('oaLootSync', newest);          // sinchronizuota iki čia; nepilnai perskaičius – kitą kartą bandysim vėl
      jset('oaLootCache', { ts: now, m: out });
      try { updateOasisRates(db); } catch (e) {}
      if (added) log(`Ataskaitos: perskaityta ${pagesRead} psl., nauji įrašai ${added}, oazių atmintyje ${Object.keys(db).length}`);
    }
    return out;
  }
  // ATSISTATYMO GREITIS KIEKVIENAI OAZEI (res./val.): iš dviejų paeiliui einančių ataskaitų. Jei ankstesnis reidas NEpilnu maišu – oazė buvo ištuštinta, todėl
  // naujesnio reido grobis / praėjęs laikas = atsistatymo greitis. Jei naujesnis maišas pilnas – tik apatinė riba (imam didesnį). Pilnas ankstesnis – tikslu nežinom, praleidžiam.
  function updateOasisRates(all) {
    const model = jget('oaRate', {}); let changed = false;
    for (const k of Object.keys(all)) {
      const arr = all[k];                                                   // naujausi pirmiau
      for (let i = arr.length - 2; i >= 0; i--) {
        const nw = arr[i], od = arr[i + 1], m = model[k] || { r: null, n: 0, ts: 0 };
        if (!nw.ts || !od.ts || nw.ts <= (m.ts || 0)) continue;
        const dt = (nw.ts - od.ts) / 3600000;
        if (dt < 0.3 || od.got >= od.cap) { model[k] = { ...m, ts: nw.ts }; changed = true; continue; }
        const sample = nw.got / dt, lb = nw.got >= nw.cap;
        const r = m.r == null ? sample : lb ? Math.max(m.r, sample) : 0.5 * m.r + 0.5 * sample;
        model[k] = { r: Math.round(r * 10) / 10, n: m.n + 1, ts: nw.ts }; changed = true;
      }
    }
    if (changed) jset('oaRate', model);
  }
  // Kada verta vėl eiti į oazę: kad per vizitą susikauptų bent REVISIT_MIN_HAUL res. (bet ne rečiau nei MAX ir ne dažniau nei 3 val.)
  const REVISIT_MIN_HAUL = 150, REVISIT_MAX_H = 12;
  const revisitH = r => r > 0 ? Math.min(REVISIT_MAX_H, Math.max(EO_RETURN_MIN[0] / 60, REVISIT_MIN_HAUL / r)) : REVISIT_MAX_H;
  // Grupės dydis į tuščią oazę pagal PASKUTINĮ plėšimą (ataskaitų sąrašas: „grobis/talpa“ – įskaitant ir tavo paties siųstus būrius):
  // pilnas maišas – oazėje dar daug resursų, būrys auga (×1,5 arba +1); mažiau nei pusė – mažėja; kitaip tiek pat.
  // x5 serveryje oazės pilnos net po 45 legionierių (2250/2250), todėl LEGIONIERIŲ grupė anksčiau fiksuota ties EO_GROUP (4 → tik 200 grobio) buvo per maža.
  // TOLIMOS OAZĖS LEGIONIERIAMS: kelionė į vieną pusę > LEG_FAR_MIN min. (x5: 12 lauk./val. → >12 lauk.) – kol kariai keliauja, oazėje ima rastis gyvūnų
  // (ataskaitose: 7 iš 15 žuvo), todėl tolimai oazei – ne mažiau LEG_FAR_GROUP legionierių (žuvusiųjų DALIS mažesnė, grobio daugiau); jei kariai nesusidaro – tolimų oazių nelieta.
  // Toliau nei FL_MAX_MIN (120 min. ≈ 24 lauk.) legionieriai neina visai (toliau – EI). Oazė, iš kurios ataskaita rodo nuostolius, tolimam režime 4 val. praleidžiama.
  // v21.76: GYVŪNŲ ATSIKŪRIMO MODELIS (vienas visoms oazių šakoms). Kol kariai keliauja, tuščioje oazėje atsiranda gyvūnų: gynyba ≈ REGROW_r × valandų (iki REGROW_DMAX).
  // REGROW_r mokosi iš ataskaitų: su nuostoliais – faktinė gynyba iš žuvusiųjų dalies (D = puolimas·x^(2/3)); be nuostolių – gynyba < ~100. Prieš siunčiant: parenkamas būrys su didžiausiu
  // pelnu (grobis − žuvusieji); jei pelnas ≤ 0 ar grobis < EV_GAIN_RATIO × nuostolis – oazės nepuolam.
  const REGROW_DEFAULT = 500, REGROW_DMAX = 2500, EV_MIN_NET = 300, EV_GAIN_RATIO = 1.3, EV_TILE_AGE_H = 0.25;
  const regrowRate = () => { const g = jget('oaRegrow', null); return g && g.n ? g.r : REGROW_DEFAULT; };
  function regrowAdd(D, dtH) {
    if (!(dtH >= 0.2 && dtH <= 4.5)) return;
    const g = jget('oaRegrow', { r: REGROW_DEFAULT, n: 0 }), sm = Math.min(REGROW_DMAX, Math.max(0, D)) / dtH;
    g.r = Math.round(Math.min(2500, Math.max(100, g.n ? 0.8 * g.r + 0.2 * sm : 0.5 * REGROW_DEFAULT + 0.5 * sm)));
    g.n = (g.n || 0) + 1; jset('oaRegrow', g);
  }
  // kada (ms) paskutinį kartą siuntėm į oazę prieš ataskaitos laiką ts (iš eoSent / flSent)
  function sentBefore(k, ts) {
    const a = (jget('eoSent', {}) || {})[k], b = ((jget('flSent', {}) || {})[k] || {}).t;
    return [a, b].filter(t => t && t < ts + 60000).sort((x, y) => y - x)[0] || 0;
  }
  // būrio pasirinkimas legionieriams: hours = kelionė + žemėlapio kopijos amžius; stock = tikėtinas oazės sandėlis; minN..maxN
  function oasisEV(stock, hours, minN, maxN) {
    const D = Math.min(REGROW_DMAX, regrowRate() * hours) + 10;
    const cap = Math.max(minN, Math.ceil(stock * 1.15 / (LEG_CARRY * 0.9) / 5) * 5), top = Math.max(1, Math.min(maxN, cap));   // daugiau karių nei reikia grobiui nunešti – nesiunčiam
    let best = null;
    for (let n = Math.max(1, minN); n <= top; n += n < 60 ? 5 : 10) {
      const x = Math.pow(D / (n * UNIT_ATT_R.t1), 1.5), f = x / (1 + x), dead = n * f, lost = dead * LEG_COST;
      const gain = Math.min((n - dead) * LEG_CARRY, stock), net = gain - lost;
      if (!best || net > best.net + 1e-9) best = { n, dead: Math.round(dead), lost: Math.round(lost), gain: Math.round(gain), net: Math.round(net), D: Math.round(D) };
    }
    return best && best.net >= EV_MIN_NET && best.gain >= EV_GAIN_RATIO * best.lost ? best : null;
  }
  const LEG_FAR_MIN = 60, LEG_FAR_GROUP = 50, LEG_FAR_LOSS_SKIP_H = 0, LEG_LOSS_SKIP_H = 0;   /* v21.71: oazė po nuostolių NEpraleidžiama (0): vis tiek ją teks išvalyti */   // LEG_FAR_*: dabar legionieriai toliau nei 1 val. neina (FL_MAX_MIN=60), taisyklė tik apsauginė
  const legFarN = (dist, isLeg) => isLeg && dist / FL_SPEED_LEG * 60 > LEG_FAR_MIN ? LEG_FAR_GROUP : 0;
  const LEG_GROUP_MAX = 60;           // legionierių į vieną oazę daugiausia (neša po 50)
  const EI_MIN_SEND = 5;              // EI (neša po 100) į oazę – bent tiek
  const LEG_MIN_SEND = 15;            // MAŽIAU legionierių į oazę nesiunčiam (x5 oazės pilnos – maži būriai veltui „vaikšto“)
  const EO_RETURN_MIN = [170, 190];   // oazė NEpilna (arba dar nežinom) – grįžtam po ~3 val.; jei grįžo pilnu maišu – vėl iškart (fullAgain)
  // MAŽI BŪRIAI TURTINGAI NEBEBŪDAMS OAZĖMS: oazių grobis senka (dauguma duoda 1–160 res., o 15 legionierių neša 750). Todėl:
  //  – oazė dar nepulta (arba ataskaita senesnė nei GROUP_STALE_H) → standartinė grupė (15 legionierių / 5 EI), kad pamatytume tikrą grobį;
  //  – žinom paskutinį grobį ir maišas NEpilnas → būrys tik tiek, kad sunešų ~GROUP_MARGIN× paskutinį grobį (bet ne mažiau LEG_MIN_SMALL / EI_MIN_SMALL, ne daugiau nei buvo);
  //  – pilnas maišas → būrys auga (×1,5), kaip anksčiau.
  // GYVŪNŲ AUGIMAS: kol kariai keliauja (iki ~1 val.), oazėje atsiranda daugiau gyvūnų. Ataskaita (79|34): skriptas matė 10 gyvūnų, kovoje buvo 25 (gynyba ×2,5) → minusinis reidas.
  // Todėl gynyba ir premija skaičiuojamos × animalGrow(): iš ataskaitų išmoktas faktinės / prognozuotos gynybos santykis (kol nėra duomenų – ANIMAL_GROW_DEFAULT)
  const ANIMAL_GROW_DEFAULT = 2.0;
  const animalGrow = () => { const g = jget('oaGrow', null); return Math.min(3, Math.max(1, g && g.n ? g.r : ANIMAL_GROW_DEFAULT)); };
  // OAZIŲ MINIMUMAS: šiame serveryje (ts50.x5) gyvūnai atsiranda ištuštintose oazėse – 15 legionierių žūdavo. Todėl į oazę – bent 50.
  // Tik šiam serveriui (pagal domeną); naujame serveryje lieka 15. Galima keisti GM reikšme 'oasisLegMin' (0 = išjungta).
  const OASIS_LEG_MIN_HOSTS = { 'ts50.x5.international.travian.com': 50 };
  const legFloor = () => { const v = GM_getValue('oasisLegMin', null); if (v != null && v !== '') return Math.max(0, +v || 0); return OASIS_LEG_MIN_HOSTS[location.hostname] || 0; };
  const legSmall = () => Math.max(LEG_MIN_SMALL, legFloor());
  const LEG_MIN_SMALL = 4, EI_MIN_SMALL = 2;     // mažiausias būrys, kai oazė ištuštėjusi (4 legionieriai neša 200, 2 EI – 200)
  const GROUP_MARGIN = 1.5, GROUP_STALE_H = 8;
  // ex – TIKĖTINAS grobis iš išmokto atsistatymo greičio (null, jei dar nežinom): tada būrys pagal jį, ne pagal paskutinį grobį
  function groupNeed(lk, useEI, ex) {
    const carry = useEI ? 100 : 50, max = useEI ? EO_GROUP_MAX : Math.max(LEG_GROUP_MAX, legFloor() + 10);
    const std = useEI ? EI_MIN_SEND : Math.max(LEG_MIN_SEND, legFloor()), small = useEI ? EI_MIN_SMALL : legSmall();
    if (lk && lk.cap && lk.got >= lk.cap) { const prevN = Math.max(1, Math.round(lk.cap / carry)); return Math.min(max, Math.max(std, prevN + 1, Math.ceil(prevN * 1.5))); }   // pilnas maišas – auga
    if (ex != null && ex >= 0) return Math.max(small, Math.min(max, Math.ceil(ex * 1.3 / carry)));
    if (!lk || !lk.cap || (lk.ts && Date.now() - lk.ts > GROUP_STALE_H * 3600000)) return std;
    const prevN = Math.max(1, Math.round(lk.cap / carry));
    return Math.max(small, Math.min(Math.max(prevN, small), Math.ceil(lk.got * GROUP_MARGIN / carry)));
  }
  function groupSize(lk, useEI, avail, ex, floor) {
    let n = Math.min(Math.max(groupNeed(lk, useEI, ex), floor || 0), avail);
    if (avail - n > 0 && avail - n < EO_MIN_TROOPS) n = avail;    // nepalikti vieno
    return n;
  }
  async function onEoScan() {
    GM_setValue('chore', '');
    await sleep(rand(2500, 5000));
    const tr = jget('eoTroops', { leg: 0, ei: 0 }), leg = tr.leg, ei = tr.ei;
    const useEI = ei >= EI_MIN_SEND || (leg < LEG_MIN_SMALL && ei >= EI_MIN_SMALL);
    const v = villageXY() || vget('xy', null); if (!v) return finishChore();
    const done = jget('eoDone', {}), now = Date.now();
    // „far“ (laisvi EI): žiedas už legionierių zonos iki EI 40 min. ribos; kitaip – artimos
    const minD = tr.far ? FL_MAX_MIN / 60 * FL_SPEED_LEG : 0;
    // laisvi EI eina vis toliau: iki EI_FAR_MAX_MIN kelio (artimesnės vis tiek pirmiau – rikiuojama pagal atstumą ir grobį)
    // SPINDULIO PLĖTIMAS: skenuojam/siunčiam tik iki rNow; kai kariai laisvi, o arti nebėra ką plėšti/valyti – spindulys +EO_R_STEP (iki EO_MAX_DIST).
    // Po 4 val. nuo paskutinio plėtimo vėl pradedam nuo artimiausių (artimos oazės jau atsigavusios po 3 val. pertraukos)
    const rMax = (useEI || tr.legArmy) ? EO_MAX_DIST : Math.min(EO_MAX_DIST, FL_MAX_MIN / 60 * FL_SPEED_LEG);   // legionieriai – ne toliau nei FL_MAX_MIN kelio
    let rNow = Math.min(rMax, vget('eoR', EO_R0) || EO_R0);
    if (rNow > EO_R0 && Date.now() - (vget('eoRts', 0) || 0) > 4 * 3600000) { rNow = EO_R0; vset('eoR', rNow); }
    const widen = () => {
      if (tr.far || rNow >= rMax) return false;
      const to = Math.min(rMax, rNow + EO_R_STEP);
      vset('eoR', to); vset('eoRts', Date.now()); vset(tr.legArmy ? 'legArmyNext' : 'eoNext', Date.now() + rand(1, 3) * 60000);
      log(`Oazės: iki ${Math.round(rNow)} lauk. nebėra kur efektyviai siųsti karių – plečiu paiešką iki ${Math.round(to)} lauk.`);
      return true;
    };
    const maxD = tr.far ? EI_FAR_MAX_MIN / 60 * FL_SPEED_EI : rNow;
    // toliau (iki EI_FAR_EXT_MIN) – TIK kai visos oazės iki maxD jau plėštos / netinka, o EI dar liko
    const extD = tr.far ? EI_FAR_EXT_MIN / 60 * FL_SPEED_EI : maxD;
    let tiles = [];
    try { tiles = await oasisTiles(v, tr.far ? extD : maxD, tr.far ? EI_FAR_SCAN_MIN : EO_NEAR_SCAN_MIN, tr.far ? 'eiOaNext' : 'eoNext'); }   // žemėlapis peržiūrimas dalimis, per kelis apsilankymus
    catch (e) { log('Oazių žemėlapio klaida:', e && e.message); return finishChore(); }
    await keepEmptyList(tiles, v);                                                    // tuščių oazių sąrašas išvedimui nuo puolimo
    const loot = await lastOasisLoot();                                          // paskutinio plėšimo grobis kiekvienoje oazėje (iš ataskaitų sąrašo) – ir legionieriams, ir EI
    const seen = new Set();
    const sent = jget('eoSent', {});
    const rates = jget('oaRate', {});                                       // išmoktas kiekvienos oazės atsistatymo greitis (res./val.)
    const lastRaid = k => Math.max((loot[k] || {}).ts || 0, sent[k] || 0);
    const rateOf = k => { const m = rates[k]; return m && m.r != null ? m.r : null; };
    const spdH = useEI ? FL_SPEED_EI : FL_SPEED_LEG;
    // tikėtinas grobis atvykimo metu = atsistatymo greitis × (laikas nuo paskutinio reido + kelionė)
    const expectedOf = (k, dist) => { const r = rateOf(k), lr = lastRaid(k); if (r == null || !lr) return null; return r * ((now - lr) / 3600000 + dist / spdH); };
    // Oazės resursų atsargos prognozė būriui su gyvūnais. Ataskaitos: 76|31 (100 gyvūnų, nepulta) – grobis 6 622; 91|51 (26 gyv., jau plėšta) – 157.
    // Taigi: žinom atsistatymo greitį – jis; žinom paskutinį grobį – jis; oazės dar nelietėme – ~OASIS_STOCK_PER_ANIMAL už gyvūną (ilgai nevalyta oazė = daug gyvūnų IR pilnas sandėlis)
    const stockOf = (k, dist, total) => {
      const ex = expectedOf(k, dist), lk = loot[k];
      if (ex != null) return Math.min(OASIS_STOCK_MAX, Math.max(0, ex));
      if (lk && lk.got) return Math.max(lk.got, OASIS_STOCK_GUESS);
      if (sent[k]) return OASIS_STOCK_GUESS;
      return Math.min(OASIS_STOCK_MAX, Math.max(OASIS_STOCK_GUESS, OASIS_STOCK_PER_ANIMAL * (total || 0)));
    };
    // menkai atsistatanti oazė: dar per anksti (kad per vizitą susikauptų bent REVISIT_MIN_HAUL res.); pilnas maišas – tinka iškart
    const notDueYet = k => { const r = rateOf(k), lr = lastRaid(k), l = loot[k]; return r != null && !!lr && !(l && l.got >= l.cap) && now - lr < revisitH(r) * 3600000; };
    // pakartotinis puolimas: paskutinė banga grįžo su PILNU maišu (ataskaita naujesnė už siuntimą) – oazė tinka iškart, nelaukiant pertraukos
    const fullAgain = k => { const l = loot[k]; return !!(l && l.got >= l.cap && l.ts && l.ts > (sent[k] || 0)); };
    // ATASKAITOS: oazė neseniai plėšta (ir tavo paties ranka) ir maišas NEpilnas – jos dar nelietinam ~3 val. (skriptas žiūri į kitas / toliau); pilnas maišas – tinka iškart
    const freshPicked = k => { const l = loot[k]; return !!(l && l.ts && l.got < l.cap && now - l.ts < EO_RETURN_MIN[0] * 60000); };
    const keyOk = c => { const k = c.x + '|' + c.y; if (seen.has(k)) return false; seen.add(k); if (freshPicked(k) || notDueYet(k)) return false; return !((done[k] || 0) > now) || fullAgain(k); };
    const toC = t => ({ x: t.position.x, y: t.position.y, dist: Math.hypot(t.position.x - v.x, t.position.y - v.y) });
    // eilė: artimesnės pirmiau; pilnas praeitas maišas – lyg 30 % arčiau, menkas (<30 %) – lyg dvigubai toliau
    const rank = c => { const l = loot[c.x + '|' + c.y]; return c.dist * (l ? (l.got >= l.cap ? 0.7 : l.got < 0.3 * l.cap ? 2 : 1) : 1); };
    const cands = tiles.filter(t => /\{k\.fo\}/.test(t.title || '') && !/\{k\.animals\}/.test(String(t.text || '')))
      .map(toC).filter(c => c.dist > minD && c.dist <= maxD && keyOk(c))
      .sort((a, b) => rank(a) - rank(b));
    const avail = useEI ? ei : leg;
    const farN = c => legFarN(c.dist, !useEI && !tr.far);
    // tolima oazė, kurioje paskutinis reidas baigėsi nuostoliais (gyvūnai) – kurį laiką nelendam (jei ataskaitos ženklą pavyko perskaityti)
    const lossSkip = c => { const l = loot[c.x + '|' + c.y]; return !!(l && l.lost && now - (l.ts || 0) < LEG_LOSS_SKIP_H * 3600000); };   // paskutinis reidas baigėsi nuostoliais (gyvūnai) – oazė LEG_LOSS_SKIP_H val. praleidžiama
    const send = (c, n, what) => {
      if (avail - n >= (useEI ? EI_MIN_SMALL : legSmall())) {                 // dar liko karių – kita grupė į kitą oazę SERIJA: ~10–25 s tarpai (kaip žmogus, siunčiantis iš eilės), statybų ciklas praleidžiamas
        vset(tr.far ? 'eiOaNext' : 'eoNext', Date.now() + rand(10, 25) * 1000);
        vset('raidBurst', Date.now() + 4 * 60000);
      } else vset('raidBurst', 0);
      const l = loot[c.x + '|' + c.y];
      done[c.x + '|' + c.y] = now + rand(...EO_RETURN_MIN) * 60000;   // ~3 val.; bet jei ataskaita parodys PILNĄ maišą – oazė tinka iškart (fullAgain), kai kariai grįžta
      jset('eoDone', done);
      sent[c.x + '|' + c.y] = now;
      for (const kk of Object.keys(sent)) if (now - sent[kk] > 24 * 3600000) delete sent[kk];
      jset('eoSent', sent);
      const withScout = OASIS_SCOUT && !tr.far && (tr.sc || 0) > OASIS_SCOUT_KEEP;      // +1 žvalgas (neprivalomas: jei forma jo nerodo – siunčiam be jo)
      jset('raidTarget', { x: c.x, y: c.y, troops: { ...(useEI ? { t5: n } : { t1: n }), ...(withScout ? { t4: 1 } : {}) }, name: what, player: 'oazė' });
      log(`${what} ${c.x}|${c.y} (${c.dist.toFixed(1)} lauk.): siunčiu ${n} ${useEI ? 'EI' : 'legionierių'}${withScout ? ' + 1 žvalgas' : ''}` + (l ? ` (praeitą kartą ${l.got}/${l.cap})` : '') + (rateOf(c.x + '|' + c.y) != null ? ` [atsistato ~${rateOf(c.x + '|' + c.y)} res./val., lankau kas ≥${revisitH(rateOf(c.x + '|' + c.y)).toFixed(1)} val.]` : ''));
      setStatus(`${what} ${c.x}|${c.y}: siunčiu ${n} ${useEI ? 'EI' : 'legion.'}`);
      startChore('raidSend', `/build.php?gid=16&tt=2&x=${c.x}&y=${c.y}`);
    };
    const tryEmpty = async (list, what) => {
      let looked = 0;
      for (const c of list) {
        if (looked >= 4) break;
        if (lossSkip(c)) continue;
        if (!useEI) {                                                   // v21.76: pelno modelis
          const k0 = c.x + '|' + c.y, ex0 = expectedOf(k0, c.dist), lk0 = loot[k0];
          const st00 = ex0 != null ? Math.min(OASIS_STOCK_MAX, Math.max(0, ex0)) : (lk0 && lk0.got ? Math.max(lk0.got, 1200) : 1200), st0 = lk0 && lk0.cap && lk0.got >= lk0.cap ? Math.min(OASIS_STOCK_MAX, Math.max(st00, Math.round(lk0.cap * GROUP_MARGIN))) : st00;
          if (!oasisEV(st0, c.dist / spdH + EV_TILE_AGE_H, Math.max(legSmall(), 1), Math.min(avail, 300))) continue;
        }
        if (Math.max(groupNeed(loot[c.x + '|' + c.y], useEI, expectedOf(c.x + '|' + c.y, c.dist)), farN(c)) > avail) continue;   // šiai oazei reikia didesnio būrio nei turim namie – žiūrim kitas (jos neliečiam)
        looked++;
        await sleep(rand(2500, 5500));
        const info = await tileAnimals(c.x, c.y);               // dar kartą patikrinti: laisva ir tikrai be gyvūnų
        if (!info.free || info.total > 0) { done[c.x + '|' + c.y] = now + 60 * 60000; continue; }
        const n = groupSize(loot[c.x + '|' + c.y], useEI, avail, expectedOf(c.x + '|' + c.y, c.dist), farN(c));
        send(c, n, what);
        return true;
      }
      return false;
    };
    if (tr.legArmy) {                                                     // PĖSTININKŲ ARMIJA: oazės su gyvūnais iki ARMY_NOHERO_MIN kelio
      const reach = ARMY_NOHERO_MIN / 60 * 6 * TROOP_SPEED;               // legionierių greitis 6
      const withA = tiles.filter(t => /\{k\.fo\}/.test(t.title || '') && /\{k\.animals\}/.test(String(t.text || '')))
        .map(toC).filter(c => c.dist <= reach && keyOk(c)).sort((a, b) => a.dist - b.dist);
      let best = null, looked = 0;
      const rawA = tiles.filter(t => /\{k\.fo\}/.test(t.title || '') && /\{k\.animals\}/.test(String(t.text || ''))).map(toC).filter(c => c.dist <= reach).length;   // diagnostika: kiek oazių su gyvūnais apskritai pasiekiama
      const why = { busy: 0, bad: 0, none: 0, weak: 0 };
      for (const c of withA) {
        if (looked >= 8) break; looked++;
        await sleep(rand(2500, 5500));
        const info = await tileAnimals(c.x, c.y), k = c.x + '|' + c.y;
        if (!info.free || !info.total) { done[k] = now + 60 * 60000; why.busy++; continue; }
        let DI = 10, ups = 0, bad = false;
        for (const a of info.animals) { const st = ANIMALS[a.u]; if (!st) { bad = true; break; } DI += a.n * st.d[0]; ups += a.n * st.up; }
        if (bad) { done[k] = now + 3 * 3600000; why.bad++; continue; }
        const DI0 = DI, gr = animalGrow(); DI = DI0 * gr; ups = ups * gr;       // kol kariai keliauja, gyvūnų daugėja – skaičiuojam su atsarga
        const stock = stockOf(k, c.dist, info.total);
        // grupės dydis: imperionai pirmiau, tada legionieriai; renkamas didžiausias pelnas, lygiu atveju – mažesnė grupė (kiti – į kitą oazę)
        // Didesnis būrys = MAŽIAU žuvusiųjų (nuostolis ~ 1/√n) ir daugiau nukautų gyvūnų, todėl dažnai verta siųsti visus.
        // OASIS_SAFETY – tik riba „ar apskritai pakanka jėgos“; nuostolis skaičiuojamas be jos (ataskaita 76|31: prognozė 37 žuvę / 89 % nukauta, faktas 36 / 89 %)
        const maxN = (tr.imp || 0) + (tr.armyLeg || 0);
        const opts = [];
        for (let n = 10; n <= maxN; n += n < 60 ? 5 : 10) {
          const a = Math.min(tr.imp || 0, n), l = n - a, att = a * UNIT_ATT_R.t3 + l * UNIT_ATT_R.t1;
          if (att <= DI * OASIS_SAFETY) continue;
          const x = Math.pow(DI / att, 1.5), f = x / (1 + x), dA = Math.round(a * f), dL = Math.round(l * f);
          const lost = dA * UNIT_COST_R.t3 + dL * UNIT_COST_R.t1, carry = (n - dA - dL) * 50;
          const bonus = Math.round(OASIS_BONUS_PER_UP * ups / (1 + Math.pow(DI / att, 1.5)));
          const profit = Math.min(carry, stock) + bonus - lost;
          if (profit <= 0 || profit < 0.5 * lost || profit < ARMY_LOW_PROFIT) continue;
          if (profit < ARMY_MIN_PROFIT && armyRoundH(c.dist, l, a) > ARMY_LOW_MAX_H) continue;   // mažo pelno rezervas – tik netoli
          opts.push({ troops: { ...(a ? { t3: a } : {}), ...(l ? { t1: l } : {}) }, n, lost, bonus, profit, deaths: dA + dL, f, rh: armyRoundH(c.dist, l, a) });
        }
        // didžiausias pelnas, bet iš variantų, kurie duoda ≥ 97 % jo – MAŽIAUSIAS būrys (dėl 6 res. daugiau nesiųsti 210 legionierių vietoj 40; kiti kariai lieka kitoms oazėms)
        const maxP = opts.reduce((m, o) => Math.max(m, o.profit), 0);
        const bo = opts.filter(o => o.profit >= 0.97 * maxP).sort((o1, o2) => o1.n - o2.n)[0] || null;
        if (!bo) { done[k] = now + rand(60, 120) * 60000; why.none++; log(`Oazė ${k} (${info.total} gyv., ${c.dist.toFixed(1)} lauk., gynyba ${DI}) – armijai netinka: ${opts.length ? 'pelnas per mažas' : (maxN * UNIT_ATT_R.t1 <= DI * OASIS_SAFETY ? `per stipri (turim ~${Math.round(maxN * UNIT_ATT_R.t1)} atakos)` : 'nepelninga / per toli rezervui')}`); continue; }
        const tier = bo.profit >= ARMY_MIN_PROFIT ? 1 : 0, sc = bo.profit / (1 + bo.rh);     // pirmenybė – pelningos (≥ 4000), tarp jų – pelnas / (1 + kelionės val.)
        log(`Oazė ${k} (${info.total} gyv., ${c.dist.toFixed(1)} lauk.) pėstininkų armija: ${bo.n} (žus ${bo.deaths}, ${bo.lost} res.), premija ~${bo.bonus}, pelnas ~${bo.profit} (${tier ? 'pirmenybinė' : 'rezervas'}, kelionė ${bo.rh.toFixed(1)} val., balas ${Math.round(sc)})`);
        if (!best || tier > best.tier || (tier === best.tier && sc > best.sc)) best = { c, bo, info, tier, sc, DI0 };
      }
      jset('eoDone', done);
      if (!best) { log(`Pėstininkų armija: nieko nesiunčiu | oazių su gyvūnais ≤${Math.round(reach)} lauk.: ${rawA}, tinkamų peržiūrai ${withA.length}, apžiūrėta ${looked} (užimta/be gyvūnų ${why.busy}, nežinomi gyvūnai ${why.bad}, netiko ${why.none}) | namie legion. ${tr.armyLeg || 0}, imp. ${tr.imp || 0}`); setStatus(widen() ? `pėstininkų armija: iki ${Math.round(rNow)} lauk. tinkamų nėra – plečiu paiešką` : 'pėstininkų armija: tinkamų oazių su gyvūnais nėra'); return finishChore(); }
      const k = best.c.x + '|' + best.c.y;
      done[k] = now + rand(...EO_COOLDOWN) * 60000; jset('eoDone', done); sent[k] = now; jset('eoSent', sent);
      { const pd = jget('oaPred', {}); pd[k] = { ts: now, DI: best.DI0, n: best.bo.n }; const ks = Object.keys(pd); if (ks.length > 60) ks.sort((a, b) => pd[a].ts - pd[b].ts).slice(0, ks.length - 60).forEach(x => delete pd[x]); jset('oaPred', pd); }
      if (maxLeft(tr, best.bo.n) >= LEG_ARMY_MIN) vset('legArmyNext', Date.now() + rand(1, 3) * 60000);   // liko karių – netrukus kita oazė
      // KARŽYGYS KARTU (XP): herojus gauna patirties už nukautus gyvūnus tik jei eina su armija. Sveikatos nuostolis ≈ žuvusiųjų dalis (kaip heroPlan); eina tik jei sveikata leidžia
      let heroIn = false;
      if (HERO_IN_ARMY && heroAtHome() && !heroHold() && !advDue()) {
        const hp = GM_getValue('heroHealth', 0) || 0, loss = 100 * (best.bo.f || 0);
        heroIn = hp >= hc().oasisMin && loss <= hc().oasisMaxLoss && hp - loss >= hc().oasisKeep;
        if (!heroIn) log(`Armija ${k}: herojus nesiunčiamas (sveikata ${Math.round(hp)} %, prognozuojamas nuostolis ~${Math.round(loss)} %)`);
      }
      const armyTroops = { ...best.bo.troops, ...(heroIn ? { t11: 1 } : {}) };
      jset('raidTarget', { x: best.c.x, y: best.c.y, troops: armyTroops, name: `oazė – pėstininkų armija (${best.info.total} gyv.)`, player: 'oazė' });
      setStatus(`oazė ${k}: ${best.bo.n} pėstininkų${heroIn ? ' + herojus' : ''} (${best.info.total} gyv.), pelnas ~${best.bo.profit}`);
      return startChore('raidSend', `/build.php?gid=16&tt=2&x=${best.c.x}&y=${best.c.y}`);
    }
    if (emptyOn() && await tryEmpty(cands, 'tuščia oazė')) return;
    if (!tr.legArmy && !tr.far) vset('eoIdleTs', Date.now());                 // tuščių oazių dabar nėra kur siųsti → legionieriai gali valyti gyvūnus
    // Tuščių neliko – EI išvalo SILPNAS oazes (keli žvėreliai), kai prognozė – nežūsta nė vienas; po to jas plėšia ir legionierių sąrašas
    if ((useEI || (tr.armyLeg || 0) + (tr.imp || 0) > 0) && EI_CLEAR_WEAK) {
      const cagesOn = GM_getValue('cagesOn', false);
      const weak = tiles.filter(t => /\{k\.fo\}/.test(t.title || '') && /\{k\.animals\}/.test(String(t.text || '')))
        .map(toC).filter(c => c.dist <= maxD && keyOk(c)).sort((a, b) => a.dist - b.dist);
      const weakPick = [];
      for (const c of weak.slice(0, 3)) {
        await sleep(rand(2500, 5500));
        const info = await tileAnimals(c.x, c.y);
        const k = c.x + '|' + c.y;
        if (!info.free || !info.total) { done[k] = now + 60 * 60000; continue; }
        if (cagesOn && info.animals.some(a => CAGE_ANIMALS.includes(a.u))) { done[k] = now + 3 * 3600000; continue; }   // narvų taikinys – herojui
        let D = 10, bad = false, ups = 0, DI = 10, DC = 10;
        for (const a of info.animals) { const st = ANIMALS[a.u]; if (!st) { bad = true; break; } D += a.n * Math.max(st.d[0], st.d[1]); DI += a.n * st.d[0]; DC += a.n * st.d[1]; ups += a.n * st.up; }
        { const gr = animalGrow(); D *= gr; DI *= gr; DC *= gr; ups *= gr; }     // gyvūnų augimas kelionės metu
        const Dw = u => { const ai = (u.t1 || 0) * UNIT_ATT_R.t1 + (u.t3 || 0) * UNIT_ATT_R.t3, ac = (u.t5 || 0) * UNIT_ATT_R.t5; return ai + ac ? (DI * ai + DC * ac) / (ai + ac) : D; };   // gynyba pagal puolėjų sudėtį
        let n = 0;
        if (!bad) for (let m = Math.max(EO_GROUP, 2); m <= Math.min(avail, EI_CLEAR_WEAK_MAX); m++) {
          const x = Math.pow(DC / (m * EI_ATTACK), 1.5), lossFrac = x / (1 + x);    // plėšimo nuostolis (EI – raiteliai: gynyba nuo raitelių)
          if (m * lossFrac < 0.3) { n = m; break; }                                // praktiškai 0 žuvusių
        }
        if (n && useEI) { send(c, n, `silpna oazė (${info.total} gyv.)`); return; }
        // KARIAI BE HEROJAUS: EI + imperionai + legionieriai (pėstininkai – tik iki ARMY_MAX_MIN kelio). Premija už nukautus gyvūnus (~160 už išlaikymo vnt.)
        // į kuprinę ateina IR BE HEROJAUS (patikrinta ataskaitoje) + oazės resursai. Siunčiam, jei (grobis + premija) − žuvusių kaina ≥ ½ žuvusių kainos
        if (!bad) {
          const all = { t5: useEI ? ei : 0, t3: c.dist * 60 / (7 * TROOP_SPEED) <= ARMY_NOHERO_MIN ? (tr.imp || 0) : 0, t1: c.dist * 60 / (6 * TROOP_SPEED) <= ARMY_NOHERO_MIN ? (tr.armyLeg || 0) : 0 };   // be herojaus pėstininkai – iki 50 min.
          // trys sudėtys: visi / tik pėstininkai (pigesni žuvusieji) / tik EI – imama pelningiausia
          const combos = [all, { t5: 0, t3: all.t3, t1: all.t1 }, { t5: all.t5, t3: 0, t1: 0 }].filter(u => u.t5 + u.t3 + u.t1 > 0).filter((u, i2, arr) => arr.findIndex(o => JSON.stringify(o) === JSON.stringify(u)) === i2);
          let bestA = null;
          // v21.77: būrio dydis pagal poreikį, ne „visi kariai“ (buvo: 2010 legionierių į oazę su 1 žiurke – visi kariai užimti ~100 min. veltui). Kiekviena sudėtis mažinama dalimis; imamas
          // būrys su didžiausiu pelnu, atėmus ~2 res. už kiekvieną užimtą karį (kariai ~2 val. užimti; kiekvienas papildomas karys duoda vis mažiau).
          const ARMY_IDLE_COST = 2;
          const FRAC = [0.01, 0.02, 0.03, 0.05, 0.07, 0.1, 0.15, 0.2, 0.3, 0.45, 0.65, 1];
          const evalU = units => {
            const att = Object.entries(units).reduce((a2, [u, m]) => a2 + m * UNIT_ATT_R[u], 0), Du = Dw(units);
            if (att <= Du * OASIS_SAFETY) return null;
            const x = Math.pow(Du / att, 1.5), lossFrac = x / (1 + x);
            const deaths = Object.fromEntries(Object.entries(units).map(([u, m]) => [u, Math.round(m * lossFrac)]));   // rodymui; skaičiuojam su TIKĖTINAIS (nuapvalintais nedaromis) nuostoliais
            const lost = Math.round(Object.entries(units).reduce((a2, [u, m]) => a2 + m * lossFrac * UNIT_COST_R[u], 0));
            const carry = (units.t5 * 100 + units.t3 * 50 + units.t1 * 50) * (1 - lossFrac);
            const stock = stockOf(k, c.dist, info.total);
            const killed = 1 / (1 + Math.pow(Du / att, 1.5)), bonus = Math.round(OASIS_BONUS_PER_UP * ups * killed);
            const gain = Math.min(carry, stock) + bonus;
            return { units, deaths, lost, gain, bonus, profit: gain - lost };
          };
          for (const base of combos) {
            const cand = [], seenU = new Set();
            for (const fr of FRAC) {
              const units = Object.fromEntries(Object.entries(base).map(([u, m]) => [u, m ? Math.max(1, Math.round(m * fr)) : 0]));
              const tot = units.t5 + units.t3 + units.t1, key = JSON.stringify(units);
              if (tot < 10 || seenU.has(key)) continue; seenU.add(key);
              const ev = evalU(units); if (ev) cand.push({ ...ev, tot });
            }
            if (!cand.length) continue;
            const ch = cand.reduce((p, q) => (q.profit - ARMY_IDLE_COST * q.tot > p.profit - ARMY_IDLE_COST * p.tot ? q : p)), units = ch.units, profit = ch.profit;   // didžiausias pelnas atėmus kariuomenės užimtumą (ARMY_IDLE_COST res. už karį)
            log(`Oazė ${k} (${info.total} gyv.) be herojaus: EI ${units.t5}, imper. ${units.t3}, legion. ${units.t1} – žus ${JSON.stringify(ch.deaths)} (${ch.lost}), grobis ~${ch.gain - ch.bonus} + premija ~${ch.bonus} → ${profit >= 0.5 * ch.lost ? 'tinka' : 'neapsimoka'} [pelnas pagal būrį: ${cand.map(x => x.tot + ':' + Math.round(x.profit)).join(' ')}]`);
            const rh = armyRoundH(c.dist, units.t1, units.t3);
            const okP = profit >= ARMY_MIN_PROFIT || (profit >= ARMY_LOW_PROFIT && rh <= ARMY_LOW_MAX_H);     // ≥ 4000 – pirmenybė; mažiau – rezervas tik netoli
            if (profit >= 0.5 * ch.lost && okP && (!bestA || profit > bestA.profit)) bestA = { units, profit, info, rh };
          }
          if (bestA) { weakPick.push({ c, k, bestA, tier: bestA.profit >= ARMY_MIN_PROFIT ? 1 : 0, sc: bestA.profit / (1 + bestA.rh) }); continue; }
        }
        done[k] = now + rand(90, 150) * 60000;                                     // per stipri – herojui
      }
      if (weakPick.length) {                                                         // iš apžiūrėtų – pirmenybinė (≥ 4000), tarp jų didžiausias pelnas / (1 + kelionės val.)
        weakPick.sort((p, q) => q.tier - p.tier || q.sc - p.sc);
        const { c, k, bestA } = weakPick[0], info = bestA.info;
        const troops = {}; for (const [u, m] of Object.entries(bestA.units)) if (m) troops[u] = m;
        done[k] = now + rand(...EO_COOLDOWN) * 60000; jset('eoDone', done); sent[k] = now; jset('eoSent', sent);
        jset('raidTarget', { x: c.x, y: c.y, troops, name: `oazė be herojaus (${info.total} gyv.)`, player: 'oazė' });
        setStatus(`oazė ${k}: kariai be herojaus (${info.total} gyv.), pelnas ~${Math.round(bestA.profit)}${weakPick[0].tier ? '' : ' (rezervas)'}`);
        startChore('raidSend', `/build.php?gid=16&tt=2&x=${c.x}&y=${c.y}`);
        return;
      }
    }
    // Visos artimos (iki maxD) užimtos darbu, o EI dar liko – tolimesnės tuščios oazės (iki EI_FAR_EXT_MIN)
    if (useEI && tr.far && extD > maxD) {
      const ext = tiles.filter(t => /\{k\.fo\}/.test(t.title || '') && !/\{k\.animals\}/.test(String(t.text || '')))
        .map(toC).filter(c => c.dist > maxD && c.dist <= extD && keyOk(c))
        .sort((a, b) => rank(a) - rank(b));
      if (await tryEmpty(ext, 'tolima tuščia oazė')) return;
    }
    jset('eoDone', done);
    setStatus(widen() ? `tuščių oazių iki ${Math.round(rNow)} lauk. nėra (ar ką tik plėštos) – plečiu paiešką` : 'tuščių oazių arti nėra (ar ką tik plėštos)');
    finishChore();
  }
  // ---- Aukso klubo „Fermų“ sąrašas tuščioms oazėms: prieš kiekvieną paleidimą patikrinamos visos oazės (API),
  //      su gyvūnais / užimtos – išjungiamos, vėl tuščios – įjungiamos, trūkstamos artimos – pridedamos; tada vienas „Pradžia“ ----
  const FL_TILE_FRESH_MIN = 30;       // oazės būvio kopija tinka siuntimui tik tiek minučių
  // Kokias oazes patikrinti žemėlapyje prieš ūkių sąrašo paleidimą (sąrašo oazės žinomos iš ankstesnio apsilankymo Susibūrimo vietoje)
  function flMapPlan(mode, avail) {
    const v = vget('xy', null); if (!v) return null;
    const per = mode === 'ei' ? FL_EI : FL_LEG, base = Object.values(per)[0] || 1;
    const speed = mode === 'ei' ? FL_SPEED_EI : FL_SPEED_LEG;
    const maxDist = mode === 'ei' ? FL_MAX_MIN_EI / 60 * FL_SPEED_EI : FL_MAX_MIN / 60 * FL_SPEED_LEG;
    const known = vget('flKnown', []) || [], now = Date.now(), sent = jget('flSent', {}), bad = jget('flBad', {});
    const rt = d => (2 * d / speed) * 3600000 + 5 * 60000;
    const coords = known.map(o => ({ k: o.x + '|' + o.y, x: o.x, y: o.y, d: Math.hypot(o.x - v.x, o.y - v.y) }))
      .filter(o => o.d <= maxDist && !(sent[o.k] && now < sent[o.k].t + rt(o.d)) && !((bad[o.k] || 0) > now))
      .sort((a, b) => (((sent[a.k] || {}).t || 0) - ((sent[b.k] || {}).t || 0)) || (a.d - b.d))
      .slice(0, Math.min(20, Math.floor(avail / base) + 4)).map(o => [o.x, o.y]);
    let scan = null;
    if (known.length < FL_MAX_SLOTS && now >= (GM_getValue('flScanNext', 0) || 0)) {
      scan = { x: v.x, y: v.y, maxDist };
    }
    return { coords, scan };
  }
  function farmListChore() {
    if (!MILITARY_ROLES.includes(ROLE) || !raidOasOn() || !emptyOn()) return false;
    if (!EMPTY_OASIS_RAID || Date.now() < (vget('flNext', 0) || 0)) return false;
    if (attackInMin() < 30) return false;
    if (defHome()) { setStatus(underAttack() ? 'puolimas artėja – legionierių sąrašas nesiunčiamas, gynėjai laukia' : 'gynėjai reiduose išjungti – legionierių sąrašas nesiunčiamas'); return false; }
    const leg = homeTroops(/Legionier|Legionnaire/), ei = homeTroops(RE_EI);
    // Tuščias oazes plėšia LEGIONIERIAI; EI – žaidėjų kaimams (raidChore). EI į oazes – tik jei FL_USE_EI.
    const useEI = FL_USE_EI && ei >= FL_EI.t5 && leg < LEG_MIN_SMALL;
    if (leg < legSmall() && !useEI) return false;                   // būrio dydį kiekvienai oazei parenka onFlRun (mažiausias – LEG_MIN_SMALL)
    GM_setValue('flSc', homeTroops(RE_LEG));
    GM_setValue('flMode', useEI ? 'ei' : 'leg');
    GM_setValue('flAvail', useEI ? ei : leg);
    vset('flNext', Date.now() + rand(...FL_EVERY) * 60000);
    // Oazių būvis (gyvūnai / užimta) ir naujų oazių paieška – TIK žemėlapyje: pirma atskiras žemėlapio žingsnis, tada Susibūrimo vieta
    const plan = flMapPlan(useEI ? 'ei' : 'leg', useEI ? ei : leg);
    if (plan && needMap(plan.coords, { name: 'flRun', url: '/build.php?gid=16&tt=99' }, FL_TILE_FRESH_MIN, plan.scan ? { scan: plan.scan } : null)) return true;
    startChore('flRun', '/build.php?gid=16&tt=99');
    return true;
  }
  // ===== AUKSO KLUBO SĄRAŠAS „Kaimai“: žvalgyti kaimai BE gynėjų (žaidėjų neaktyvūs ir natarai) – visi vienu „Pradžia“ =====
  // Sąrašą „Kaimai“ (kiekviename kariniame kaime) sukuri pats Susibūrimo vietoje → Fermų sąrašas, ir įdedi bent vieną taikinį.
  // Skriptas pats prideda/įjungia/išjungia taikinius: įjungti TIK tie, kurių šviežia žvalgyba rodo 0 gynėjų ir kur mūsų EI dabar nekeliauja.
  // Žvalgybą ir „gynybos numušimą“ (kai gynėjų yra) ir toliau daro paprasti plėšimai (raidChore).
  const VL_ON = true;
  const VL_NO_CREATE = true;   // v22.09: fermų sąrašų skriptas nekuria – vartotojas juos susikūrė pats
  const VL_NAME = /(^|[\s>:\-–])Kaimai(?![A-Za-zĄ-žĄČĘĖĮŠŲŪŽąčęėįšųūž])/i;
  const VL_FAST_NAME = /Kaimai\s+greiti/i, VL_FAST_EVERY = [30, 40], VL_FAST_RUN = 2;   // v22.96: turtingų taikinių sąrašas – kas 30–40 min.   // v22.08: po pavadinimo gali eiti skaičiai („Kaimai11/77“)                                // antraštė gali turėti papildomo teksto prieš pavadinimą – nebelaikom jos tik pradžioje
  // Sąrašo „Kaimai“ PALEIDIMAS: kas VL_EVERY min. (atsitiktinai 30–60) – pauzė / miegas (inPause) jo nenutraukia, tikrinama anksčiau. Nieko neišsiuntus – VL_RETRY.
  // Banga į tą patį taikinį – ne dažniau kaip VL_WAVE_MIN; kol nežinomas atsistatymo greitis (rate) – pagal seną formulę (40 min. + 4 min. už lauką).
  const VL_EVERY = [30, 60], VL_RETRY = [10, 20], VL_WAVE_MIN = 30;
  // v21.88: „Kaimai" PILNO SĄRAŠO režimas – kas valandą paspaudžia „Pradžia", išsiunčia VISĄ sąrašą kaip sukonfigūruota (tavo kariai, tavo taikiniai),
  //          NEperrašo sąrašo (skirtingai nei įprastas režimas). Siunčia TIK jei namie užtenka karių VISAM reidui; kitaip laukia. Nuostolingus taikinius (raudonas/kelis kartus geltonas) išjungia.
  const VL_FULL = () => GM_getValue('vlFull', false) === true;
  const VL_FULL_DEACT = () => GM_getValue('vlFullDeact', true) !== false;   // nuostolingų taikinių auto-išjungimas (galima išjungti)
  const VL_FULL_EVERY = [58, 64], VL_FULL_RETRY = [12, 20], VL_FULL_HOME_FRAC = 0.95;
  // v23.01: su tolimais taikiniais dalis karių visada kelyje – laukti, kol VISI grįš, nebeverta: siunčiam, kai namie ≥ VL_FULL_MIN_FRAC reikiamų
  //  (dar kelyje esantys taikiniai neskaičiuojami); trūkstamiems taikiniams žaidimas tiesiog nesiunčia, kiti išeina
  const VL_FULL_MIN_FRAC = 0.5;
  const VL_FULL_HOME = { t1: () => GM_getValue('vlAvailLeg', 0) || 0, t5: () => GM_getValue('vlAvail', 0) || 0 };   // kurių karių namų kiekį mokam patikrinti (romėnai: t1 legionieriai, t5 EI)
  // KAIMŲ KORTELIŲ ŽVALGYBA: žemėlapyje atidarius kaimo kortelę matomos VISOS jam skirtos ataskaitos (ir aljansiečių) su grobiu/talpa. Taip randami kaimai, iš kurių kiti neša pilnus maišus.
  const VL_OFF_RECHECK_H = 24, VL_OFF_ALLY_H = 72;   // v23.10: išjungtų dėl nuostolių kortelių tikrinimas kas parą; įjungiam, jei kiti plėšia be nuostolių ≤72 val.
  const POP_INTEL = true, POP_EVERY = [9, 16], POP_PER_RUN = 3, POP_RECHECK_H = 2, POP_RICH_RECHECK_H = 0.75, POP_FRESH_H = 6;
  // SEKIMAS: visi galimi taikiniai (neaktyvūs / aljansiečių plėšiami / natarai ≤ EI_RAID_MAX_DIST) įrašomi į sąrašą „Kaimai“ IŠJUNGTI – sąrašas tampa ilgalaike taikinių atmintimi
  // (žaidime matyti, ką radom; išlieka, jei dingtų skripto duomenys); įjungiami tik saugūs (žr. vlSafe). Naujų – iki 15 per paleidimą, ne dažniau kaip kas 30 min.
  const VL_TRACK = true, VL_MAX_SLOTS = 100;
  // „pasyvus“ taikinys: neaktyvus žaidėjas, aljansiečių plėšiamas (48 val.) ar natarai
  // v22.99: DIDELI ŽAIDĖJAI – kurių populiacija (žaidėjų statistika) DIDESNĖ už mano (× PL_BIG_RATIO) – NEPUOLAMI niekur (sąrašai, bandomieji, pavieniai reidai),
  //  NEBENT juos jau plėšia mūsų aljansas (aljanso ataskaitos / kaimo kortelė: grobis be didelių nuostolių per PL_ALLY_H val.). Augimas fermos nenustato
  //  (pastatytas kaimas neauga – ten gali būti auginami kariai), todėl kaimų augimas čia nevertinamas. Natarai – išimtis.
  const PL_BIG_RATIO = 1.0, PL_ALLY_H = 72, PL_STATS_H = [10, 14];
  let plStatsBusy = false;
  const plStatsDue = () => { const st = jget('plStats', null); return !plStatsBusy && !!totalPop() && !(st && Date.now() < (st.next || 0)); };
  async function plStatsScan(force) {
    if (plStatsBusy) return false;
    const now = Date.now(), st0 = jget('plStats', null);
    if (!force && st0 && now < (st0.next || 0)) return false;
    const my = totalPop(); if (!my) return false;
    plStatsBusy = true;
    try {
      const thr = Math.round(my * PL_BIG_RATIO), big = {}, names = {};
      for (let pg = 1; pg <= 60; pg++) {
        await sleep(rand(...BG_PAGE_GAP), true);
        const r = await fetch('/statistics/player?page=' + pg, { credentials: 'include' }); if (!r.ok) throw new Error('HTTP ' + r.status);
        const d = new DOMParser().parseFromString(await r.text(), 'text/html');
        const rows = [...d.querySelectorAll('#player tbody tr')].map(tr => ({ uid: +(((tr.querySelector('.pla a') || {}).getAttribute ? tr.querySelector('.pla a').getAttribute('href') : '').match(/profile\/(\d+)/) || [])[1] || 0,
          name: clean((tr.querySelector('.pla') || {}).textContent || '').trim(), pop: parseInt(((tr.querySelector('.pop') || {}).textContent || '').replace(/\D/g, ''), 10) || 0 })).filter(x => x.pop);
        if (!rows.length) break;
        for (const x of rows) if (x.pop > thr) { if (x.uid) big[x.uid] = x.pop; if (x.name) names[plKey(x.name)] = x.pop; }
        if (rows[rows.length - 1].pop <= thr) break;                        // statistika surikiuota pagal populiaciją – toliau tik mažesni
      }
      jset('plStats', { ts: now, next: now + rand(...PL_STATS_H) * 3600000, my, thr, big, names });
      log(`Žaidėjų statistika: mano populiacija ${my}, „dideli“ (> ${thr}) – ${Object.keys(big).length} žaidėjų – jų nepuolam, nebent juos plėšia aljansas`);
    } catch (e) { log('Žaidėjų statistikos klaida:', e && e.message); const s1 = st0 || {}; s1.next = now + 30 * 60000; jset('plStats', s1); }
    finally { plStatsBusy = false; }
    return true;
  }
  let plMemo = null;
  const plStatsGet = now => { if (!plMemo || Math.abs(now - plMemo.t) > 60000) plMemo = { t: now, s: jget('plStats', null) }; return plMemo.s; };
  const plBigPop = (f, now = Date.now()) => { const s = plStatsGet(now); if (!s || !f || isNatar(f)) return 0; return (f.uid && s.big && s.big[f.uid]) || (s.names && s.names[plKey(f.player)]) || 0; };
  const plAllyFarmed = (f, now) => !!(f && f.allyFarm && now - f.allyFarm < PL_ALLY_H * 3600000);
  const plBlocked = (f, now = Date.now()) => !!plBigPop(f, now) && !plAllyFarmed(f, now);
  const vlPassive = (f, now) => !plBlocked(f, now) && (f.st === 'NEAKTYVUS' || f.st === 'galbūt neaktyvus' || !!(f.allyFarm && now - f.allyFarm < 48 * 3600000) || !!(f.surrFarm && now - f.surrFarm < SURR_KEEP_H * 3600000) || !!(RAID_NATARS && isNatar(f)));
  function vlSafe(f, r, now) {
    if (!r || (r.block || 0) > now || scoutBarred(r, f, now)) return false;
    const H = isNatar(f) ? null : hotStock(r, now);                          // „karštas“ taikinys (aljansiečių / mūsų didelis grobis be gynėjų ≤ HOT_H val.) – ir aktyvaus žaidėjo kaimas
    if (H && vlWorthK({ ...r, stock: H, def: 0, defInf: 0 }, f, true)) return true;
    if (f.active) return false;                                              // aktyvūs – tik „karšti“
    const freshMs = (isNatar(f) ? NATAR_SCOUT_H : 24) * 3600000;
    const allyOk = r.ally && r.ally.units === 0 && now - r.ally.ts < Math.min(12 * 3600000, freshMs);
    const ownOk = r.scoutRes === 1 && (r.defUnits === 0 || r.def === 0) && now - (r.defTs || 0) < freshMs && stockFreshFor(r, f, now) && vlWorthK(r, f, false);
    if (allyOk && stockFreshFor(r, f, now) && vlWorthK(r, f, false) || ownOk) return true;
    // be šviežios žvalgybos: žinomas be gynėjų + tikėtinas grobis pagal ankstesnį reidą; ne dažniau nei paprasti plėšimai
    const E = blindEst(f, r, now);
    return E != null && E >= RAID_MIN_STOCK && now - Math.max(r.last || 0, r.lastRaidTs || 0) > (r.rate != null ? VL_WAVE_MIN : 40 + (f.dist || 0) * 4) * 60000 && vlWorthK({ ...r, stock: E }, f, false);
  }
  const vlStock = (f, r, now) => (!isNatar(f) && hotStock(r, now)) ? { s: hotStock(r, now), m: 1, hot: true } : stockFreshFor(r, f, now) ? { s: r.stock, m: STOCK_MARGIN } : { s: blindEst(f, r, now) || 0, m: (r.rate != null && !(r.lastCap && r.lastLoot >= 0.95 * r.lastCap)) ? 1 : 1.3 };   // pagal greitį (rate) įvertis jau turi ×1,3 atsargą   // akla: su atsarga, kad maišas nebūtų „pilnas“ ir išmoktume tikrą kiekį
  // Ar REALIAI siunčiamas kiekis (vlUnits) apsimoka: vlSafe vertina pagal optimalų (net 36–100 EI) būrį, kuriame žūtys suapvalėja iki 0, o į sąrašą dedam tik tiek EI, kiek reikia grobiui panešti –
  // mažas būrys praranda ~1 EI (bazinė gynyba ~250). Todėl: tikėtinas grobis − tikėtinos žūtys × EI kaina turi būti ≥ VL_MIN_NET.
  const VL_MIN_NET = 300;
  // v21.62: pagal atstumą nuo siunčiančio kaimo – iki VL_LEG_DIST laukelių plėšia LEGIONIERIAI (pigūs: ~400, neša 50, puolimas 40, kaimo gynyba vertinama pėstininkų), toliau – EI (greiti, brangūs: 1410, neša 100).
  // Taip EI neišsenka ir nežūva mažuose artimuose reiduose. Legionieriai – ir gynėjai: kol puolimas artėja / „Gynėjai reiduose“ išjungta – neišsiunčiami.
  const PLG_N = 8, PLG_NEG_RUN = 5, VL_LOSS_RUN = 3;                                      // nuostolių langas: paskutiniai 8 reidai; 5 minusiniai iš eilės – stabdom
  const VL_LEG_DIST = 10, LEG_ATTACK = 40, LEG_CARRY = 50, LEG_COST = 400;
  const VL_LEG_MIN = 5, VL_LEG_CLEAR_MAX = 150, VL_LEG_HOT_MAX = 400, VL_LEG_RAID_MAX = 60;
  const RE_LEGION = /(?:Legionier\S*|Legionnaire\S*)/;
  const vlKind = f => ((f && f.dist != null ? f.dist : 99) <= VL_LEG_DIST) ? 'leg' : 'ei';
  const vlDefInf = r => (r && (r.defInf != null ? r.defInf : r.def)) || 0;
  function legRaidPlan(r, cap) {                                         // kaip eiRaidPlan, bet legionieriams ir pėstininkų gynybai
    if (!r || !r.stock) return null;
    let best = null;
    for (let n = VL_LEG_MIN; n <= cap; n++) {
      if (n * LEG_ATTACK <= vlDefInf(r) * CLEAR_SAFETY + vdefOf(r)) continue;
      const d = raidDeaths(n, LEG_ATTACK, vlDefInf(r), vdefOf(r)), loot = Math.min(r.stock, n * LEG_CARRY), v = loot - d * LEG_COST;
      if (loot < RAID_WORTH * d * LEG_COST || v <= 0 || loot < RAID_MIN_STOCK) continue;
      if (!best || v > best.v) best = { n, deaths: d, loot, v };
    }
    return best;
  }
  // Kuriuos vienetus galima siųsti į taikinį: toliau nei VL_LEG_DIST – tik EI; arčiau – ir EI, ir legionierius (EI, jei jų užtenka; kitaip legionieriai – žr. onVlRun)
  const vlAllowed = f => ((f && f.dist != null ? f.dist : 99) <= VL_LEG_DIST) ? ['ei', 'leg'] : ['ei'];
  const vlWorthOne = (r, kind, hot) => kind === 'leg' ? !!legRaidPlan(r, hot ? VL_LEG_HOT_MAX : VL_LEG_CLEAR_MAX) : worthRaid(r, hot ? HOT_MAX_EI : 100);
  const vlWorthK = (r, f, hot) => vlAllowed(f).some(k => vlWorthOne(r, k, hot));
  function vlWorth(f, r, now, kind) {
    if (!kind) return vlAllowed(f).some(k => vlWorth(f, r, now, k));
    const st = vlStock(f, r || {}, now), n = vlUnits(f, kind);
    if (kind === 'leg') {
      const loot = Math.min(st.s || 0, n * LEG_CARRY);
      if (loot < RAID_MIN_STOCK) return false;
      const d = raidDeaths(n, LEG_ATTACK, vlDefInf(r), vdefOf(r));
      return loot - d * LEG_COST >= VL_MIN_NET;
    }
    const loot = Math.min(st.s || 0, n * EI_CARRY);
    if (loot < RAID_MIN_STOCK) return false;
    const d = raidDeaths(n, EI_ATTACK, (r || {}).def || 0, vdefOf(r));
    return loot - d * EI_COST >= VL_MIN_NET;
  }
  const vlUnits = (f, kind) => {
    const now = Date.now(), rr = jget('raids', {})[f.x + '|' + f.y] || {}, st = vlStock(f, rr, now);
    if (kind === 'leg') {                                           // pagal grobį (neša 50), bet ne mažiau nei geriausias pagal žūtis būrys
      const cap = st.hot ? VL_LEG_HOT_MAX : VL_LEG_CLEAR_MAX;
      if (!st.s) return Math.min(VL_LEG_RAID_MAX, Math.max(VL_LEG_MIN, Math.ceil((f.pop || 0) / 10)));
      const need = Math.max(VL_LEG_MIN, Math.ceil(st.s * st.m / LEG_CARRY)), pl = legRaidPlan({ ...rr, stock: st.s * st.m }, Math.min(cap, Math.ceil(need * 1.5)));   // iki +50 % virš grobio poreikio, jei taip žūva mažiau (kad neužimtume visų legionierių vienam taikiniui)
      return Math.min(cap, Math.max(need, pl ? pl.n : 0));
    }
    return Math.min(st.hot ? HOT_MAX_EI : eiCap({ stock: st.s }), Math.max(RAID_MIN_EI, st.s ? Math.ceil(st.s * st.m / EI_CARRY) : Math.min(RAID_MAX_EI, Math.ceil((f.pop || 0) / 25))));
  };   // kai grobis žinomas/įvertintas – kariai TIK pagal jį (mažėja kartu su grobiu); gyventojų grindys – tik be jokios informacijos
  function vlTargets(v, now) {                                          // saugūs taikiniai šiam kaimui (be atstumo/skrydžio filtrų)
    const farms = jget('farms', {}), raids = jget('raids', {});
    return Object.values(farms).map(f => ({ ...f, ...farmStatus(f), dist: Math.hypot(f.x - v.x, f.y - v.y), pop: (f.hist[f.hist.length - 1] || [0, 0])[1] }))
      .map(f => ({ ...f, active: !vlPassive(f, now) }))
      .filter(f => (!f.active || !!hotStock(raids[f.x + '|' + f.y], now)) && !plBlocked(f, now) && f.pop >= RAID_MIN_POP && !/WW Village/i.test(f.name || '') && !isMyAlly(f))   // v22.96: be atstumo ribos
      .filter(f => vlSafe(f, raids[f.x + '|' + f.y], now))
      .map(f => ({ ...f, kinds: vlAllowed(f).filter(k => vlWorth(f, raids[f.x + '|' + f.y], now, k)) }))
      .filter(f => f.kinds.length)
      .map(f => ({ ...f, pph: raidPph(raids[f.x + '|' + f.y], f.dist) }))
      .sort((a, b) => {                                                  // v21.64: pirmi – išmokti pelningi (pagal tikrą pelną per kario valandą), tada dar neišmokti (pagal įvertį), gale – išmokti nepelningi
        const g = x => x.pph == null ? 1 : x.pph > 0 ? 0 : 2, ga = g(a), gb = g(b);
        return ga !== gb ? ga - gb : ga === 1 ? farmScore(b) - farmScore(a) : b.pph - a.pph;
      });
  }
  function vlCands(v, now) {                                            // visi galimi taikiniai (be „saugumo“ tikrinimo)
    const raids = jget('raids', {});
    return Object.values(jget('farms', {})).map(f => ({ ...f, ...farmStatus(f), dist: Math.hypot(f.x - v.x, f.y - v.y), pop: (f.hist[f.hist.length - 1] || [0, 0])[1] }))
      .filter(f => { const r = raids[f.x + '|' + f.y]; return (vlPassive(f, now) || (r && (r.ally || (r.lastRaidTs && now - r.lastRaidTs < 14 * 86400000)))) && !plBlocked(f, now) && f.pop >= RAID_MIN_POP && !/WW Village/i.test(f.name || '') && !isMyAlly(f) && !scoutBarred(r, f, now); })   // v22.96: be atstumo ribos
      .sort((a, b) => farmScore(b) - farmScore(a));
  }
  const vlTrackPending = (v, now) => { const arr = (jget('vlTracked', {})[DID]) || [], have = new Set(arr); if (arr.length >= VL_MAX_SLOTS) return 0; return vlCands(v, now).filter(f => !have.has(f.x + '|' + f.y)).length; };
  // ---- Kaimų kortelių žvalgyba (žr. POP_INTEL) ----
  function popCandidates(v, now) {
    const farms = jget('farms', {}), raids = jget('raids', {}), chk = jget('popChk', {}), offK = new Set(jget('vlOffKeys', []) || []);
    return Object.values(farms).map(f => ({ ...f, dist: Math.hypot(f.x - v.x, f.y - v.y), pop: (f.hist[f.hist.length - 1] || [0, 0])[1] }))
      .filter(f => f.pop >= RAID_MIN_POP && !isNatar(f) && !isMyAlly(f) && !/WW Village/i.test(f.name || '') && !scoutBarred(raids[f.x + '|' + f.y], f, now))   // v22.96: be atstumo ribos
      .map(f => { const k = f.x + '|' + f.y, c = chk[k], r = raids[k] || {}, rich = !!(r.rich && now - r.rich.ts < 12 * 3600000);
        const sf = f.surrFarm && now - f.surrFarm < SURR_KEEP_H * 3600000;   // v22.80: apylinkėse dažni mūšiai – kortelę tikrinam pirmiau
        const off = offK.has(k);                                             // v23.10: išjungtas sąraše dėl nuostolių – kortelė kartą per parą, pirmiau kitų
        return { ...f, k, due: !c || now - c.ts >= (rich ? POP_RICH_RECHECK_H : POP_RECHECK_H) * 3600000 || !!(sf && f.surrLast > c.ts), sc: farmScore(f) * (!c ? 2 : 1) * (rich ? 4 : 1) * ((r.lastLoot || 0) >= 1500 ? 1.5 : 1) * (sf ? 3 : 1) * (off ? 5 : 1), off, cts: c ? c.ts : 0 }; })
      .filter(f => !f.off || !f.cts || now - f.cts >= VL_OFF_RECHECK_H * 3600000)
      .filter(f => f.due).sort((a, b) => b.sc - a.sc);
  }
  function popIntelChore() {
    if (!POP_INTEL || !MILITARY_ROLES.includes(ROLE) || Date.now() < (vget('popNext', 0) || 0)) return false;
    if (attackInMin() < 20) return false;
    const v = villageXY() || vget('xy', null); if (!v) return false;
    const list = popCandidates(v, Date.now());
    if (!list.length) { vset('popNext', Date.now() + rand(25, 40) * 60000); return false; }
    vset('popNext', Date.now() + rand(...POP_EVERY) * 60000);
    jset('popTargets', list.slice(0, POP_PER_RUN).map(c => ({ x: c.x, y: c.y })));
    startChore('popIntel', `/karte.php?x=${list[0].x}&y=${list[0].y}`);
    return true;
  }
  async function onPopIntel() {
    GM_setValue('chore', '');
    await sleep(rand(2500, 4500));
    const v = villageXY() || vget('xy', null), tg = jget('popTargets', []);
    let n = 0, hot = 0, sum = [];
    for (const t of tg) {
      const k = t.x + '|' + t.y;
      let info;
      try { await sleep(rand(1800, 4200)); info = await tileFetch(t.x, t.y); } catch (e) { log('Kaimo kortelė ' + k + ': klaida ' + (e && e.message)); break; }
      n++;
      const now = Date.now(), raids = jget('raids', {}), st = raids[k] || { good: 0, bad: 0 }, farms = jget('farms', {}), f = farms[k];
      const dist = v ? Math.hypot(t.x - v.x, t.y - v.y) : 10, oneWay = dist / FL_SPEED_EI * 3600000;
      // mūsų pačių ataskaitos (jau perskaitytos ar dar ne) – praleidžiam: radimas šalia mūsų siuntimo laiko
      const ours = r => (st.lastRaidTs && Math.abs(r.ts - st.lastRaidTs) < 120000) || (st.last && r.ts >= st.last - 60000 && r.ts - st.last <= oneWay + 25 * 60000);
      const recent = (info.reps || []).filter(r => !ours(r) && now - r.ts < POP_FRESH_H * 3600000).sort((a, b) => b.ts - a.ts);
      const chk = jget('popChk', {}); chk[k] = { ts: now, n: recent.length }; jset('popChk', chk);
      if (!recent.length) continue;
      const danger = recent.find(r => r.ic >= 3 || (r.ic === 2 && !(r.got >= 2 * HOT_MIN_LOOT)));   // nuostoliai, bet grobis didelis (≥ 6000) – ne pavojus: nuostolis nežinomas, bet pelnas didelis. Maišo pilnumas nesvarbus – kiti gali siųsti 1000 raitelių, parnešti 30 000 iš 100 000 talpos
      const full = recent.filter(r => (r.ic === 1 || r.ic === 2) && r.got > 0);
      const nw = recent[0];
      if (danger && danger.ts >= (nw.ts - 3600000)) { st.popDanger = danger.ts; raids[k] = st; jset('raids', raids); sum.push(`${k}: kitų reidai su nuostoliais – praleidžiu`); continue; }
      { const cl = recent.find(r => r.ic === 1 && r.got > 0); if (cl && cl.ts > (st.allyClean || 0)) { st.allyClean = cl.ts; raids[k] = st; jset('raids', raids); } }   // v23.10: kiti plėšia BE nuostolių
      if ((nw.ic === 1 || nw.ic === 2) && nw.got > 0 && (!st.ally || (st.ally.ts || 0) < nw.ts)) {
        const loot = Math.max(...full.filter(r => now - r.ts < 3 * 3600000).map(r => r.got), nw.got);
        st.ally = { def: null, defInf: null, units: 0, loot, lost: 0, ts: nw.ts, src: 'kortelė' };
        if (st.scoutRes === undefined) { st.scoutRes = 1; st.def = 0; st.defInf = 0; st.defUnits = 0; st.defTs = nw.ts; st.scouted = st.scouted || nw.ts; }   // kiti neša grobį be nuostolių – laikom be gynėjų
        if (f && !isMyAlly(f)) { f.allyFarm = now; farms[k] = f; jset('farms', farms); }
        if (full.length >= 2 && full.reduce((a, r) => a + r.got, 0) / full.length >= 2500) st.rich = { ts: now, n: full.length, avg: Math.round(full.reduce((a, r) => a + r.got, 0) / full.length) };
        raids[k] = st; jset('raids', raids);
        if (loot >= HOT_MIN_LOOT) hot++;
        sum.push(`${k}: ${recent.length} ataskaitos per ${POP_FRESH_H} val., paskutinė ${nw.got}/${nw.cap}${loot >= HOT_MIN_LOOT ? ' → KARŠTAS' : ''}${st.rich ? ', turtingas (vid. ' + st.rich.avg + ')' : ''}`);
      }
    }
    log(`Kaimų kortelės: peržiūrėta ${n}${hot ? ', karštų ' + hot : ''}${sum.length ? ' | ' + sum.join(' ; ') : ''}`);
    return finishChore();
  }
  // ---- v22.96: „KAIMAI GREITI“ – turtingi taikiniai kas VL_FAST_EVERY min. (pilnas sąrašas „Kaimai“ – kas ~60 min.). Pusinis / tuščias maišas ar nuostoliai →
  //  taikinys grąžinamas į „Kaimai“ (ten vėl įjungiamas), pralaimėtas – išjungiamas abiejuose.
  function vlFastChore() {
    if (!VL_FULL() || !VL_ON || !raidVilOn() || !MILITARY_ROLES.includes(ROLE) || !vget('vlFastHas', false) || Date.now() < (vget('vlFastNext', 0) || 0)) return false;
    vset('vlFastNext', Date.now() + rand(...VL_FAST_EVERY) * 60000);
    if (attackInMin() < 30) return false;
    GM_setValue('vlAvail', homeTroops(RE_EI)); GM_setValue('vlAvailLeg', defHome() ? 0 : homeTroops(RE_LEGION));
    startChore('vlFastRun', '/build.php?gid=16&tt=99');
    return true;
  }
  async function onVlFastRun() {
    GM_setValue('chore', '');
    await sleep(rand(3000, 5000));
    const w = await waitFor(() => flFindList(VL_FAST_NAME), 12000);
    if (!w) { vset('vlFastHas', false); return finishChore(); }
    const fid = flListId(w), now = Date.now(), raids = jget('raids', {});
    const rows = [...w.querySelectorAll('tr.slot')].map(tr => {
      const m = slotCoord(tr), c = tr.querySelector('input[data-slot-id]'), si = tr.querySelector('td.lastRaid .lastRaidState'), bc = tr.querySelector('td.lastRaid [class*="bounty_"]');
      const units = {}; tr.querySelectorAll('td.troops [class*="unit_small"]').forEach((e, j) => { const u = (e.className.match(/\bt(\d+)\b/) || [])[0]; const n = parseInt(clean(((tr.querySelectorAll('td.troops .value')[j]) || {}).textContent || '').replace(/\D/g, ''), 10) || 0; if (u && n) units[u] = (units[u] || 0) + n; });
      const lrv = [...tr.querySelectorAll('td.lastRaid .value')].map(e => clean(e.textContent).trim());
      return m && c ? { id: +c.getAttribute('data-slot-id'), x: +m[1], y: +m[2], units, disabled: /disabled/.test(tr.className), raidTxt: lrv[0] || '', bounty: bc ? ((bc.className.match(/bounty_(full|half|empty)/) || [])[1] || null) : null,
        losses: !!(si && /withLosses|lost|defeat/i.test(si.className)), lost: !!(si && /lost|defeat/i.test(si.className) && !/withLosses/i.test(si.className)) } : null;
    }).filter(Boolean);
    const upd = [], fByK = {}; for (const f of Object.values(jget('farms', {}) || {})) fByK[f.x + '|' + f.y] = f;
    for (const sl of rows) {
      if (sl.disabled) continue;
      const k = sl.x + '|' + sl.y, r = raids[k] || {};
      if (plBlocked(fByK[k], now) || isMyAlly(fByK[k] || {})) { upd.push({ id: sl.id, listId: fid, x: sl.x, y: sl.y, active: false }); r.fast = null; raids[k] = r; actLog(`„Kaimai greiti“: ${k} – didelis žaidėjas / „nepulti“ – išjungtas`, 'w'); continue; }
      if (!sl.raidTxt || r.fastFor === sl.raidTxt) continue;               // dar nesiųsta iš šio sąrašo / jau įvertinta
      r.fastFor = sl.raidTxt;
      if (sl.lost) { upd.push({ id: sl.id, listId: fid, x: sl.x, y: sl.y, active: false }); r.fast = null; actLog(`„Kaimai greiti“: ${k} – mūšis pralaimėtas – išjungtas`); }
      else if (sl.bounty !== 'full' || sl.losses) {
        upd.push({ id: sl.id, listId: fid, x: sl.x, y: sl.y, active: false });
        if (r.fast && r.fast.normId) upd.push({ id: r.fast.normId, listId: r.fast.normList, x: sl.x, y: sl.y, active: true });
        r.fast = null; r.fullRun = 0; actLog(`„Kaimai greiti“: ${k} – ${sl.losses ? 'nuostoliai' : sl.bounty === 'half' ? 'pusinis maišas' : 'tuščias'} → atgal į „Kaimai“`);
      }
      raids[k] = r;
    }
    jset('raids', raids);
    if (upd.length) { try { await flApi('PUT', '/api/v1/farm-list/slot?force', { slots: upd }); } catch (e) { log('„Kaimai greiti“ klaida:', e && e.message); } }
    const off = new Set(upd.filter(u => u.listId === fid && u.active === false).map(u => u.id));
    const live = rows.filter(sl => !sl.disabled && !off.has(sl.id));
    if (!live.length) { vset('vlFastHas', rows.some(sl => !sl.disabled && !off.has(sl.id))); setStatus('„Kaimai greiti“: aktyvių taikinių nėra'); return finishChore(); }
    const need = {}; for (const sl of live) for (const [u, n] of Object.entries(sl.units)) need[u] = (need[u] || 0) + n;
    for (const [u, n] of Object.entries(need)) { if (!VL_FULL_HOME[u]) continue; const home = VL_FULL_HOME[u](); if (home * VL_FULL_HOME_FRAC < n) { vset('vlFastNext', Date.now() + rand(8, 15) * 60000); setStatus(`„Kaimai greiti“: nepakanka karių (${u} reikia ${n}, namie ${home}) – vėliau`); return finishChore(); } }
    GM_setValue('chore', 'vlFastStart'); GM_setValue('choreTs', Date.now()); GM_setValue('navTs', Date.now());
    later(rand(2, 5), () => location.reload());
  }
  async function onVlFastStart() {
    GM_setValue('chore', '');
    await sleep(rand(2500, 4500));
    const w = await waitFor(() => flFindList(VL_FAST_NAME), 12000);
    const btn = w && [...w.querySelectorAll('button.startFarmList')].find(b => b.offsetParent && !b.disabled && !/disabled/.test(b.className));
    if (!btn) { setStatus('„Kaimai greiti“: mygtuko „Pradžia“ nėra'); return finishChore(); }
    hClick(btn); log('Sąrašas „Kaimai greiti“ paleistas'); setStatus('„Kaimai greiti“ paleistas');
    await sleep(rand(2500, 4000)); finishChore();
  }
  function vlChore() {
    if (VL_FULL()) {
      if (!VL_ON || !raidVilOn() || !MILITARY_ROLES.includes(ROLE) || Date.now() < (vget('vlNext', 0) || 0)) return false;
      if ((GM_getValue('vlMissing2@' + DID, 0) || 0) > Date.now()) return false;
      if (attackInMin() < 30) { vset('vlNext', Date.now() + rand(...VL_FULL_RETRY) * 60000); return false; }   // pilnas sąrašas su legionieriais – artėjant puolimui neleidžiam (gynėjai lieka); bandom po 12–20 min.
      const ei = homeTroops(RE_EI), leg = defHome() ? 0 : homeTroops(RE_LEGION);
      if (ei < RAID_MIN_EI && leg < VL_LEG_MIN) { vset('vlNext', Date.now() + rand(...VL_FULL_RETRY) * 60000); return false; }   // visai nėra karių
      vset('vlNext', Date.now() + rand(...VL_FULL_RETRY) * 60000);   // onVlStart nustatys VL_FULL_EVERY, kai pavyks paleisti
      GM_setValue('vlAvail', ei); GM_setValue('vlAvailLeg', leg);
      startChore('vlRun', '/build.php?gid=16&tt=99');
      return true;
    }
    if (!VL_ON || !goldOn() || !raidVilOn() || !MILITARY_ROLES.includes(ROLE) || Date.now() < (vget('vlNext', 0) || 0)) return false;
    if ((GM_getValue('vlMissing2@' + DID, 0) || 0) > Date.now()) return false;
    const atkSoon = attackInMin() < 30;                                     // v22.48: artėja puolimas – tik EI
    const ei = homeTroops(RE_EI), leg = defHome() || atkSoon ? 0 : homeTroops(RE_LEGION);   // legionieriai – ir gynėjai: puolimui artėjant / „Gynėjai reiduose“ išjungus nesiunčiami
    if (atkSoon && ei < RAID_MIN_EI) return false;
    if (ei < RAID_MIN_EI && leg < VL_LEG_MIN) return false;
    vset('vlNext', Date.now() + rand(...VL_RETRY) * 60000);                // paleidimas (onVlStart) nustato VL_EVERY; nieko neišsiuntus – bandom greičiau
    const v = vget('xy', null); if (!v) return false;
    const tg = vlTargets(v, Date.now());
    if (!tg.length) {
      // saugių taikinių nėra: sąrašą vis tiek sukuriam (jei jo dar nėra), kad jis jau būtų; kitu atveju – tik pasakom, kodėl nieko nesiunčiam (kas 90 min.)
      // (bet jei yra dar neįrašytų į sąrašą galimų taikinių – paleidžiam sekimui, ne dažniau kaip kas 30 min.)
      const trackDue = VL_TRACK && Date.now() > (vget('vlTrackNext', 0) || 0) && Date.now() > (GM_getValue('vlTrackOff@' + DID, 0) || 0) && vlTrackPending(v, Date.now()) > 0;
      if (vget('vlListId', 0) && !trackDue) {
        if (Date.now() - (vget('vlWhyTs', 0) || 0) > 90 * 60000) {
          vset('vlWhyTs', Date.now());
          const fm = Object.values(jget('farms', {})).map(f => ({ ...f, ...farmStatus(f), dist: Math.hypot(f.x - v.x, f.y - v.y) }))/* v22.97: be atstumo ribos */;
          const inact = fm.filter(f => f.st === 'NEAKTYVUS' || f.st === 'galbūt neaktyvus' || (f.allyFarm && Date.now() - f.allyFarm < 48 * 3600000)).length;
          log(`Sąrašas „Kaimai“: saugių taikinių nėra – žinomų kaimų: ${fm.length}, iš jų neaktyvių/aljansiečių plėšiamų: ${inact} (reikia, kad kaimas būtų žvalgytas be gynėjų per ${SCOUT_RECHECK_H} val. ir kad tikėtinas grobis apsimokėtų)`);
        }
        return false;
      }
    }
    GM_setValue('vlAvail', ei); GM_setValue('vlAvailLeg', leg);
    startChore('vlRun', '/build.php?gid=16&tt=99');
    return true;
  }
  // Ūkių sąrašai piešiami po puslapio įkėlimo (React) – prieš nuspręsdami „sąrašo nėra“ (ir kurdami naują) palaukiam, kol atsiras
  const waitFor = async (fn, maxMs) => { const t0 = Date.now(); let r = fn(); while (!r && Date.now() - t0 < maxMs) { await new Promise(res => setTimeout(res, 400)); r = fn(); } return r; };
  // v22.08: fermų sąrašo radimas. KLAIDA buvo: antraštė „Kaimai‭11/77…“ – išvalius krypties ženklus gaunasi „Kaimai11/77“, ir „\b“ nebesuveikdavo → sąrašas „nerastas“,
  // skriptas kurdavo naują (tuščią) ir 2 val. nebebandydavo. Dabar: pirmiausia tikslus pavadinimas (.farmListName), tik ŠIO kaimo skiltyje, ne „Apleistuose“.
  function flFindList(nameRe) {
    const all = [...document.querySelectorAll('.farmListWrapper')].filter(w => !w.closest('.abandonedFarmLists'));
    const nm = w => clean((w.querySelector('.farmListName') || {}).textContent || '').trim();
    const hd = w => clean((w.querySelector('.farmListHeader') || {}).textContent || '');
    const ok = w => { const n = nm(w); if (nameRe === VL_NAME && VL_FAST_NAME.test(n || hd(w))) return false; return n ? nameRe.test(n) : nameRe.test(hd(w)); };   // v22.96: „Kaimai greiti“ – atskiras
    const me = clean(ownVillageName() || '').trim();
    const vil = w => { const sec = w.closest('.villageWrapper'); const e = sec && sec.querySelector('.villageName, [class*=villageName]'); return e ? clean(e.textContent).trim() : ''; };
    const mine = all.filter(w => ok(w) && me && vil(w) === me);
    if (mine.length) return mine.sort((a, b) => b.querySelectorAll('tr.slot').length - a.querySelectorAll('tr.slot').length)[0];   // jei keli – su daugiausia taikinių
    return all.find(w => ok(w) && !vil(w)) || null;                                     // senas puslapio išdėstymas be kaimų skilčių
  }
  const vlWrapper = () => flFindList(VL_NAME);
  // v22.10: VISI šio kaimo „Kaimai…“ sąrašai („Kaimai“, „Kaimai 2“…), didžiausias pirmas
  function flFindLists(nameRe) {
    const me = clean(ownVillageName() || '').trim();
    const nm = w => clean((w.querySelector('.farmListName') || {}).textContent || '').trim();
    const vil = w => { const sec = w.closest('.villageWrapper'); const e = sec && sec.querySelector('.villageName, [class*=villageName]'); return e ? clean(e.textContent).trim() : ''; };
    const ok = w => { const n = nm(w) || clean((w.querySelector('.farmListHeader') || {}).textContent || ''); if (nameRe === VL_NAME && VL_FAST_NAME.test(n)) return false; return nameRe.test(n); };
    const all = [...document.querySelectorAll('.farmListWrapper')].filter(w => !w.closest('.abandonedFarmLists') && ok(w));
    const mine = all.filter(w => me && vil(w) === me);
    return (mine.length ? mine : all.filter(w => !vil(w))).sort((a, b) => b.querySelectorAll('tr.slot').length - a.querySelectorAll('tr.slot').length);
  }
  const flListId = w => { const cb = w && w.querySelector('input[data-farm-list-id]'); return cb ? +cb.getAttribute('data-farm-list-id') : 0; };
  // v22.13: Travian pakeitė eilutės HTML – „(x|y)“ tekste nebėra, koordinatės tik nuorodoje td.target a (…/map?x=84&y=29). Skaitom abu būdus.
  function slotCoord(tr) {
    let m = clean(tr.textContent).replace(/\u2212/g, '-').match(/\((-?\d+)\|(-?\d+)\)/);
    if (m) return m;
    const a = tr.querySelector('td.target a, a[href*="map"]'), h = a ? (a.getAttribute('href') || '') : '';
    m = h.match(/[?&]x=(-?\d+)(?:&amp;|&)y=(-?\d+)/);
    return m ? [m[0], m[1], m[2]] : null;
  }
  const flSlotXY = w => [...w.querySelectorAll('tr.slot')].map(tr => { const m = slotCoord(tr); return m ? m[1] + '|' + m[2] : null; }).filter(Boolean);
  // ---- v22.93: PILNO SĄRAŠO PRITAIKYMAS kiekvienam taikiniui (gyvai 09.12: x sąraše 77 taikiniai, 53 iš jų paskutinį kartą parnešė < 50 resursų, 5 didžiausi – 38 tūkst. iš 41,6 tūkst.):
  //  • pilnas maišas → grupė ×1,5 (iki VL_ADAPT_MAX); pusinis → grupė pagal parneštą grobį × 1,3 (bet ne mažiau nei VL_ADAPT_MIN_CARRY talpos);
  //  • „šiukšlinis“ taikinys (< VL_JUNK_LOOT) 2 kartus iš eilės → pristabdomas VL_JUNK_PAUSE_H val.; tuščias be nuostolių → VL_EMPTY_PAUSE_H val.; po to vėl bandomas;
  //  • pristabdymus skriptas pats ir grąžina (registre „vlPaused“); tavo ar nuostolių išjungtų taikinių neliečia. Grobis / maišas – iš paties sąrašo eilutės.
  const VL_JUNK_PAUSE = false;   // v23.01: smulkus grobis irgi grobis – nepristabdom (tik tuščius)
  const VL_ADAPT = true, VL_JUNK_LOOT = 50, VL_JUNK_PAUSE_H = 12, VL_EMPTY_PAUSE_H = 6, VL_ADAPT_GROW = 1.5, VL_ADAPT_SLACK = 1.3, VL_ADAPT_MIN_CARRY = 250;
  const VL_ADAPT_MAX = { t1: 400, t5: 100 }, VL_CARRY = { t1: 50, t2: 20, t3: 50, t4: 0, t5: 100, t6: 70, t7: 0, t8: 0, t9: 0, t10: 3000 };
  const unitsFull = u => { const o = {}; for (let i = 1; i <= 10; i++) o['t' + i] = (u && u['t' + i]) || 0; return o; };
  const unitsCarry = u => Object.entries(u || {}).reduce((a, [k, n]) => a + (VL_CARRY[k] || 0) * n, 0);
  function vlScaleUnits(u, f) {
    const o = {}; for (const [k, n] of Object.entries(u || {})) if (n > 0) o[k] = Math.max(1, Math.min(VL_ADAPT_MAX[k] || 9999, Math.round(n * f)));
    return o;
  }
  // v23.08: BANDOMASIS (aklas, be žvalgybos) taikinys – TIK su įrodymu iš ataskaitų: aljansas jį sėkmingai plėšia (≤72 val.), mūsų reidas be gynėjų (≤7 d.),
  //  šviežia žvalgyba be gynėjų (≤24 val.) arba natarai. Gyvai: 7 bandomieji (po 4 EI) į aktyvių B&B/RED/War-C žaidėjų kaimus – visi EI žuvo.
  //  Kiti kandidatai pirmiau ŽVALGOMI (1 žvalgas – pavienių reidų žvalgyba), ir į sąrašą patenka tik pasirodę saugūs (vlTargets).
  const vlScoutClear = (r, now) => !!r && r.scoutRes === 1 && ((r.def || 0) === 0 || (r.defUnits || 0) === 0) && now - (r.defTs || 0) < 24 * 3600000;
  const vlProbeOk = (f, r, now) => !!((f && RAID_NATARS && isNatar(f)) || (f && f.allyFarm && now - f.allyFarm < 72 * 3600000) ||
    (r && r.ally && r.ally.units === 0 && now - (r.ally.ts || 0) < 72 * 3600000) || (r && r.lastRaidTs && now - r.lastRaidTs < 7 * 86400000 && !((r.lastDefU || 0) > 0) && (r.lastLoot || 0) > 0) || vlScoutClear(r, now));
  async function vlAdapt(rows, deactIds, listId, now) {
    const paused = new Set(); if (!VL_ADAPT) return paused;
    const reg = jget('vlPaused', {}) || {}, raids = jget('raids', {}), upd = [], notes = [];
    const fByK = {}; for (const f of Object.values(jget('farms', {}) || {})) fByK[f.x + '|' + f.y] = f;
    for (const sl of rows) {
      const k = sl.x + '|' + sl.y, r = raids[k] || {}, pr = reg[sl.id];
      if (deactIds.has(sl.id)) { delete reg[sl.id]; continue; }
      if (sl.disabled) {                                                   // mūsų pristabdytas – laikas grąžinti?
        if (pr && pr.why === 'scout') {                                    // v23.08: laukia žvalgybos – grąžinam tik kai yra įrodymas
          if (vlProbeOk(fByK[k], r, now)) { delete reg[sl.id]; sl.reactivated = true; upd.push({ id: sl.id, listId: sl.listId || listId, x: sl.x, y: sl.y, active: true }); notes.push(`${k} – žvalgyba/ataskaitos rodo saugų – įjungtas`); }
          else paused.add(sl.id);
          continue;
        }
        if (pr && pr.until <= now) { delete reg[sl.id]; sl.reactivated = true; upd.push({ id: sl.id, listId: sl.listId || listId, x: sl.x, y: sl.y, active: true }); notes.push(`${k} vėl įjungtas`); }
        else if (pr) paused.add(sl.id);
        continue;
      }
      if (!sl.raidTxt && !sl.busy && !vlProbeOk(fByK[k], r, now)) {         // v23.08: dar nesiųstas, įrodymų nėra – pristabdom, kol pažvalgys
        reg[sl.id] = { until: now + 30 * 86400000, why: 'scout', k }; paused.add(sl.id); upd.push({ id: sl.id, listId: sl.listId || listId, x: sl.x, y: sl.y, active: false });
        notes.push(`${k} – be žvalgybos, laukia`); continue;
      }
      if (sl.bounty == null || sl.loot == null || !sl.raidTxt || r.adaptFor === sl.raidTxt) continue;   // to paties reido dar kartą nevertinam
      r.adaptFor = sl.raidTxt;
      const carry = unitsCarry(sl.units); if (!carry) { raids[k] = r; continue; }
      let nu = null, pauseH = 0;
      if (sl.bounty === 'empty' && !sl.losses) { pauseH = VL_EMPTY_PAUSE_H; r.junk = 0; }
      else if (VL_JUNK_PAUSE && sl.loot < VL_JUNK_LOOT) { r.junk = (r.junk || 0) + 1; if (r.junk >= 2) { pauseH = VL_JUNK_PAUSE_H; r.junk = 1; } }
      else {
        r.junk = 0;
        r.fullRun = sl.bounty === 'full' && !sl.losses ? (r.fullRun || 0) + 1 : 0;   // v22.96: pilnų maišų serija (greitajam sąrašui)
        if (sl.bounty === 'full' && !sl.losses) nu = vlScaleUnits(sl.units, VL_ADAPT_GROW);
        else if (sl.bounty === 'half') { const want = Math.max(VL_ADAPT_MIN_CARRY, sl.loot * VL_ADAPT_SLACK); if (want < carry * 0.8) nu = vlScaleUnits(sl.units, want / carry); }
      }
      raids[k] = r;
      if (pauseH) { reg[sl.id] = { until: now + pauseH * 3600000, k }; paused.add(sl.id); upd.push({ id: sl.id, listId: sl.listId || listId, x: sl.x, y: sl.y, active: false }); notes.push(`${k} pristabdytas ${pauseH} val. (grobis ${sl.loot})`); continue; }
      if (nu && JSON.stringify(nu) !== JSON.stringify(Object.fromEntries(Object.entries(sl.units).filter(([, n]) => n > 0)))) {
        upd.push({ id: sl.id, listId: sl.listId || listId, x: sl.x, y: sl.y, units: unitsFull(nu), active: true });
        notes.push(`${k} ${Object.entries(sl.units).map(([u, n]) => n + u).join('+')} → ${Object.entries(nu).map(([u, n]) => n + u).join('+')} (${sl.bounty}, ${sl.loot})`);
        sl.units = nu; sl.cnt = Object.values(nu).reduce((a, b) => a + b, 0);
      }
    }
    // v22.96: PERKĖLIMAS Į „Kaimai greiti“ – VL_FAST_RUN pilni maišai iš eilės be nuostolių, o grupė jau didžiausia (t1 400 / t5 100)
    const atMax = u => Object.entries(VL_ADAPT_MAX).some(([k, m]) => (u[k] || 0) >= m);
    const promo = rows.filter(sl => !sl.disabled && !deactIds.has(sl.id) && !paused.has(sl.id) && ((raids[sl.x + '|' + sl.y] || {}).fullRun || 0) >= VL_FAST_RUN && atMax(sl.units || {}) && !sl.losses);
    if (promo.length) {
      try {
        let fw = flFindList(VL_FAST_NAME), fid = fw ? flListId(fw) : (vget('vlFastId', 0) || 0);
        if (!fid) { fid = await flCreate('Kaimai greiti', { t5: RAID_MIN_EI }); if (fid) { vset('vlFastId', fid); actLog('Sukurtas fermų sąrašas „Kaimai greiti“ (turtingiems taikiniams, kas 30–40 min.)'); } }
        if (fid) for (const sl of promo) {
          const k = sl.x + '|' + sl.y, r = raids[k] || {};
          await flApi('POST', '/api/v1/farm-list/slot', { slots: [{ listId: fid, x: sl.x, y: sl.y, units: unitsFull(sl.units), active: true, abandoned: false }] });
          upd.push({ id: sl.id, listId: sl.listId || listId, x: sl.x, y: sl.y, active: false }); paused.add(sl.id);
          r.fast = { normId: sl.id, normList: sl.listId || listId, ts: now }; r.fullRun = 0; raids[k] = r;
          notes.push(`${k} → „Kaimai greiti“`); actLog(`Fermų sąrašas: ${k} perkeltas į „Kaimai greiti“ (${VL_FAST_RUN} pilni maišai iš eilės, grupė didžiausia)`);
          vset('vlFastHas', true); await sleep(rand(1500, 3500));
        }
      } catch (e) { log('Perkėlimo į „Kaimai greiti“ klaida:', e && e.message); }
    }
    jset('raids', raids); jset('vlPaused', reg);
    if (upd.length) { try { await flApi('PUT', '/api/v1/farm-list/slot?force', { slots: upd }); log(`Kaimų sąrašas – pritaikyta ${upd.length}: ${notes.slice(0, 12).join('; ')}${notes.length > 12 ? '…' : ''}`); }
      catch (e) { log('Kaimų sąrašo pritaikymo klaida:', e && e.message); } }
    return paused;
  }
  // v22.10: PILDYMAS pilno sąrašo režime – nauji rasti ir apsimokantys taikiniai (vlTargets) įrašomi AKTYVŪS į esamą „Kaimai“; naujas sąrašas („Kaimai 2“…) kuriamas TIK kai visi pilni (100)
  const VL_FILL = true, VL_FILL_EVERY = 30;
  const VL_ADD_MAX = 60;                                                  // v22.96: per vieną paleidimą (kas ~30–60 min.) – iki 60 naujų (sąrašas pilnas → naujas „Kaimai N“)
  const VL_PROBE_MIN_POP = 30, VL_PROBE_LEG = 10, VL_PROBE_EI = 4;          // v22.93: bandomojo taikinio grupė (neša ~500)
  async function vlFill(now) {
    if (!VL_FILL || now < (vget('vlFillNext', 0) || 0)) return 0;
    vset('vlFillNext', now + VL_FILL_EVERY * 60000);
    const v = villageXY() || vget('xy', null); if (!v) return 0;
    const lists = flFindLists(VL_NAME); if (!lists.length) return 0;
    const allLists = [...document.querySelectorAll('.farmListWrapper')].filter(w => !w.closest('.abandonedFarmLists'));   // v22.93: ir kitų kaimų sąrašuose esantys – kad tų pačių neplėštų du kaimai
    const inAny = new Set(lists.concat(allLists).flatMap(flSlotXY));
    let cands = vlTargets(v, now).filter(f => !inAny.has(f.x + '|' + f.y)).slice(0, VL_ADD_MAX);
    // v22.93: BANDOMIEJI taikiniai – per kelias savaites saugių (žvalgytų) atsirado vos keli. Pilnas sąrašas vis tiek siunčiamas „aklai“, o nuostolingi išjungiami
    // automatiškai (raudonas – iškart, 3× geltonas – po to), todėl galimi taikiniai (neaktyvūs / aljansiečių / apylinkių plėšiami / natarai) įrašomi su MAŽA grupe;
    // pagal grobį grupė vėliau auga ar mažėja (vlAdapt). Nededami: žinomi su gynėjais (48 val.), užblokuoti, žvalgų žūties vietos, „nepulti“ sąrašas.
    if (cands.length < VL_ADD_MAX) {
      const raids = jget('raids', {}), taken = new Set([...inAny, ...cands.map(c => c.x + '|' + c.y)]), legHome = defHome() ? 0 : (GM_getValue('vlAvailLeg', 0) || 0);
      const defended = r => !!r && (((r.def || 0) > 0 || (r.defUnits || 0) > 0) && now - (r.defTs || 0) < 48 * 3600000 || ((r.lastDefU || 0) > 0 && now - (r.lastRaidTs || 0) < 48 * 3600000));
      const probes = vlCands(v, now).filter(f => { const r = raids[f.x + '|' + f.y]; return !taken.has(f.x + '|' + f.y) && f.pop >= VL_PROBE_MIN_POP && vlProbeOk(f, r, now) && !(r && ((r.block || 0) > now || scoutBarred(r, f, now) || defended(r))); })
        .sort((a, b) => (b.pop / (4 + b.dist)) - (a.pop / (4 + a.dist)))
        .slice(0, VL_ADD_MAX - cands.length)
        .map(f => ({ ...f, kinds: [f.dist <= VL_LEG_DIST && legHome >= VL_PROBE_LEG ? 'leg' : 'ei'], probe: true }));
      cands = cands.concat(probes);
    }
    if (!cands.length) return 0;
    let tgt = lists.find(L => L.querySelectorAll('tr.slot').length < VL_MAX_SLOTS), tid = tgt ? flListId(tgt) : 0;
    let room = tgt ? VL_MAX_SLOTS - tgt.querySelectorAll('tr.slot').length : 0;
    if (!tgt) {                                                            // visi sąrašai pilni – naujas
      const name = 'Kaimai ' + (lists.length + 1);
      tid = await flCreate(name, { t5: RAID_MIN_EI }); room = VL_MAX_SLOTS;
      actLog(`Fermų sąrašai pilni (${lists.length} × ${VL_MAX_SLOTS}) – sukurtas naujas „${name}“`, 'w');
    }
    if (!tid) return 0;
    const unitsOf = (n, kind) => kind === 'leg' ? ({ t1: n, t2: 0, t3: 0, t4: 0, t5: 0, t6: 0, t7: 0, t8: 0, t9: 0, t10: 0 }) : ({ t1: 0, t2: 0, t3: 0, t4: 0, t5: n, t6: 0, t7: 0, t8: 0, t9: 0, t10: 0 });
    const add = cands.slice(0, room).map(f => { const kind = f.kinds.includes('ei') && (f.dist > VL_LEG_DIST || !f.kinds.includes('leg')) ? 'ei' : 'leg'; return { listId: tid, x: f.x, y: f.y, units: unitsOf(f.probe ? (kind === 'leg' ? VL_PROBE_LEG : VL_PROBE_EI) : vlUnits(f, kind), kind), active: true, abandoned: false, _k: kind, _p: !!f.probe }; });
    const n = await flAddSlots(add.map(({ _k, _p, ...a }) => a), VL_ADD_MAX);
    actLog(`Fermų sąrašas: įrašyti ${n} nauji taikiniai (${add.slice(0, n).map(a => a.x + '|' + a.y + ' ' + (a._k === 'leg' ? a.units.t1 + ' leg.' : a.units.t5 + ' EI') + (a._p ? ' – bandomasis' : '')).join(', ')})`);
    return n;
  }
  // PILNO SĄRAŠO režimas: nieko neperrašom – tik išjungiam nuostolingus taikinius ir, jei karių užtenka VISAM reidui, spaudžiam „Pradžia"
  async function onVlRunFull(w, listId) {
    const now = Date.now(), raids = jget('raids', {});
    try { if (await vlFill(now)) { GM_setValue('chore', 'vlRun'); GM_setValue('choreTs', Date.now()); GM_setValue('navTs', Date.now()); return later(rand(3, 6), () => location.reload()); } }   // v22.10: įrašėm naujų – perskaitom sąrašus iš naujo
    catch (e) { log('Fermų sąrašo pildymo klaida:', e && e.message); }
    const lists = (() => { const L = flFindLists(VL_NAME); return L.length ? L : [w]; })();
    const rows = lists.flatMap(L => { const lid = flListId(L) || listId; return [...L.querySelectorAll('tr.slot')].map(tr => {
      const m = slotCoord(tr);
      const c = tr.querySelector('input[data-slot-id]');
      const si = tr.querySelector('td.lastRaid .lastRaidState');
      const unitEl = tr.querySelector('[class*="unit_small"]');
      // v22.93: kariai pagal rūšį (anksčiau „100 leg. + 2 EI“ būdavo perskaitoma kaip 1002 vieneto rūšies t1 → klaidingas „nepakanka karių“)
      const units = {}; tr.querySelectorAll('td.troops [class*="unit_small"]').forEach((e, j) => { const u = (e.className.match(/\bt(\d+)\b/) || [])[0]; const n = parseInt(clean(((tr.querySelectorAll('td.troops .value')[j]) || {}).textContent || '').replace(/\D/g, ''), 10) || 0; if (u && n) units[u] = (units[u] || 0) + n; });
      const lrv = [...tr.querySelectorAll('td.lastRaid .value')].map(e => clean(e.textContent).trim()), bc = tr.querySelector('td.lastRaid [class*="bounty_"]');
      return m && c ? {
        id: +c.getAttribute('data-slot-id'), x: +m[1], y: +m[2],
        unit: unitEl ? (unitEl.className.match(/t\d+/) || ['?'])[0] : '?',
        units, cnt: Object.values(units).reduce((a, b) => a + b, 0),
        raidTxt: lrv[0] || '', loot: lrv.length >= 2 ? (parseInt(lrv[1].replace(/\D/g, ''), 10) || 0) : null,
        bounty: bc ? ((bc.className.match(/bounty_(full|half|empty)/) || [])[1] || null) : null,
        disabled: /disabled/.test(tr.className), busy: !!tr.querySelector('td.state [class*="attack"]'),
        losses: !!(si && /withLosses|lost|defeat/i.test(si.className)),
        lost: !!(si && /lost|defeat/i.test(si.className) && !/withLosses/i.test(si.className)), listId: lid
      } : null;
    }); }).filter(Boolean);
    // v23.10–11: VISŲ IŠJUNGTŲ PERŽIŪRA – kartą per parą jų kortelės tikrinamos (popIntel); jei po mūsų paskutinio reido / išjungimo kiti juos plėšia
    //  BE nuostolių (≤ VL_OFF_ALLY_H val.), taikinys vėl įjungiamas – be žvalgų. Lieka išjungti: didesnių žaidėjų (kurių aljansas neplėšia) ir „nepulti“.
    //  Laukiantys žvalgybos (vlPaused „scout“) – irgi tikrinami kortelėmis (įjungia vlAdapt pagal tą patį įrodymą).
    { const fByK = {}; for (const f of Object.values(jget('farms', {}) || {})) fByK[f.x + '|' + f.y] = f;
      const reg = jget('vlPaused', {}) || {}, offKeys = [], back = [];
      for (const sl of rows) {
        if (!sl.disabled) continue;
        const k = sl.x + '|' + sl.y, r = raids[k] || {}, f = fByK[k];
        if (reg[sl.id]) { if (reg[sl.id].why === 'scout') offKeys.push(k); continue; }   // mūsų pristabdyti – grąžina vlAdapt
        offKeys.push(k);
        const clean = Math.max(r.allyClean || 0, r.ally && r.ally.src !== 'kortelė' && (r.ally.units || 0) === 0 && !(r.ally.lost > 0) ? (r.ally.ts || 0) : 0);
        const since = r.offTs || r.lastRaidTs || 0;
        if (clean > since && now - clean < VL_OFF_ALLY_H * 3600000 && !(r.popDanger > clean) && !(f && (plBlocked(f, now) || isMyAlly(f)))) {
          back.push({ id: sl.id, listId: sl.listId || listId, x: sl.x, y: sl.y, active: true }); sl.reactivated = true;
          r.offWhy = null; r.yrun = 0; raids[k] = r;
          actLog(`Fermų sąrašas: ${k} – kiti jį plėšia be nuostolių (${hhmm(clean)}) – vėl įjungtas`);
        }
      }
      jset('vlOffKeys', offKeys.filter(k => !back.some(b => b.x + '|' + b.y === k)));
      if (back.length) { try { await flApi('PUT', '/api/v1/farm-list/slot?force', { slots: back }); } catch (e) { log('Kaimų sąrašo įjungimo klaida:', e && e.message); } }
    }
    // NUOSTOLIŲ PERŽIŪRA (kaip ataskaitų tikrinimas): raudonas – iškart; geltonas VL_LOSS_RUN kartų iš eilės – išjungiam
    const deact = [];
    { const fByK = {}; for (const f of Object.values(jget('farms', {}) || {})) fByK[f.x + '|' + f.y] = f;   // v22.77: „nepulti“ sąrašo taikiniai – išjungiami visada
      for (const sl of rows) { if (sl.disabled) continue; const f = fByK[sl.x + '|' + sl.y]; if (f && isMyAlly(f)) { deact.push(sl); log(`Kaimų sąrašas: ${sl.x}|${sl.y} („${f.player || '?'}“ [${f.ally || ''}]) – „nepulti“ sąraše – išjungiu taikinį`); }
        else if (f && plBlocked(f, now)) { deact.push(sl); actLog(`Fermų sąrašas: ${sl.x}|${sl.y} („${f.player || '?'}“ [${f.ally || ''}], ${plBigPop(f, now)} gyv.) – žymiai didesnis už mane, aljansas neplėšia – taikinys išjungtas`, 'w'); } } }
    if (VL_FULL_DEACT()) for (const sl of rows) {
      if (deact.includes(sl)) continue;
      if (sl.disabled) continue;
      const k = sl.x + '|' + sl.y, r = raids[k] || {};
      if (sl.lost) { deact.push(sl); r.yrun = 0; r.offTs = now; r.offWhy = 'lost'; raids[k] = r; log(`Kaimų sąrašas: ${k} – mūšis pralaimėtas – išjungiu taikinį`); continue; }
      if (sl.losses) { r.yrun = (r.yrun || 0) + 1; raids[k] = r; if (r.yrun >= VL_LOSS_RUN) { deact.push(sl); r.yrun = 0; r.offTs = now; r.offWhy = 'loss'; raids[k] = r; log(`Kaimų sąrašas: ${k} – ${VL_LOSS_RUN} reidai su nuostoliais – išjungiu taikinį`); } }
      else if (r.yrun) { r.yrun = 0; raids[k] = r; }
    }
    jset('raids', raids);
    const deactIds = new Set(deact.map(s => s.id));
    if (deact.length) { try { await flApi('PUT', '/api/v1/farm-list/slot?force', { slots: deact.map(sl => ({ id: sl.id, listId: sl.listId || listId, x: sl.x, y: sl.y, active: false })) }); } catch (e) { log('Kaimų sąrašo išjungimo klaida:', e && e.message); } }
    // KARIŲ PAKANKAMUMAS pilnam reidui
    const need = {};
    const pausedIds = await vlAdapt(rows, deactIds, listId, now);           // v22.93: kiekvienam taikiniui savas dydis / dažnis
    for (const sl of rows) { if ((sl.disabled && !sl.reactivated) || deactIds.has(sl.id) || pausedIds.has(sl.id) || !sl.cnt || sl.busy) continue; for (const [u, n] of Object.entries(sl.units || { [sl.unit]: sl.cnt })) need[u] = (need[u] || 0) + n; }
    let short = null;
    for (const [u, n] of Object.entries(need)) { if (!VL_FULL_HOME[u]) continue; const home = VL_FULL_HOME[u](); if (home < n * VL_FULL_MIN_FRAC) { short = { u, n, home }; break; } }
    if (short) {
      vset('vlNext', Date.now() + rand(...VL_FULL_RETRY) * 60000);
      const nm = { t1: 'legionierių', t5: 'EI' }[short.u] || short.u;
      setStatus(`Kaimų sąrašas: nepakanka karių pilnam reidui (reikia ${short.n} ${nm}, namie ${short.home}) – laukiu`);
      if (now - (vget('vlFullWhyTs', 0) || 0) > 25 * 60000) { vset('vlFullWhyTs', now); log(`Kaimų sąrašas (pilnas): nepakanka karių (reikia ${short.n} ${nm}, namie ${short.home}) – praleidžiu, bandysiu vėliau`); }
      return finishChore();
    }
    const live = rows.filter(s => (!s.disabled || s.reactivated) && !deactIds.has(s.id) && !pausedIds.has(s.id));
    if (!live.length) { setStatus('Kaimų sąrašas: nėra aktyvių taikinių'); return finishChore(); }
    jset('vlChosen', live.map(s => s.x + '|' + s.y));
    GM_setValue('raidNote', `${hhmm(now)} ${ownVillageName()}: Kaimų sąrašas (pilnas) – ${live.length} taikinių${deact.length ? ', išjungta nuostolingų ' + deact.length : ''}`);
    GM_setValue('chore', 'vlStart'); GM_setValue('choreTs', Date.now()); GM_setValue('navTs', Date.now());
    later(rand(2, 5), () => location.reload());
  }
  async function onVlRun() {
    GM_setValue('chore', '');
    await sleep(rand(3000, 5000));
    const w = await waitFor(vlWrapper, 12000);
    if (!w && VL_NO_CREATE && !MILITARY_ROLES.includes(ROLE)) {          // v22.74: HAMMER / kariniame kaime be sąrašo – sukuriam                                            // v22.09: sąrašus kuri pats – skriptas jų NEkuria, tik paleidžia esamą
      GM_setValue('vlMissing2@' + DID, Date.now() + 30 * 60000);
      if (Date.now() - (vget('vlNoListLog', 0) || 0) > 3 * 3600000) { vset('vlNoListLog', Date.now()); actLog('⚠ sąrašo „Kaimai“ šiame kaime nerandu – naujo nekuriu (sukurk ranka), bandysiu po 30 min.', 'w'); }
      setStatus('sąrašo „Kaimai“ šiame kaime nėra – nekuriu'); return finishChore();
    }
    if (!w) {                                                            // sąrašo nėra – skriptas jį sukuria pats
      if (Date.now() - (vget('vlCreateTs', 0) || 0) < 30 * 60000) { GM_setValue('vlMissing2@' + DID, Date.now() + 2 * 3600000); setStatus('sąrašo „Kaimai“ sukurti nepavyko – sukurk ranka'); return finishChore(); }
      vset('vlCreateTs', Date.now());
      try { const id = await flCreate('Kaimai', { t5: RAID_MIN_EI }); if (id) vset('vlListId', id); log('Sukurtas fermų sąrašas „Kaimai“', id); setStatus('sukurtas sąrašas „Kaimai“'); }
      catch (e) { log('Sąrašo „Kaimai“ kūrimo klaida:', e && e.message); GM_setValue('vlMissing2@' + DID, Date.now() + 2 * 3600000); setStatus('sąrašo „Kaimai“ sukurti nepavyko – sukurk ranka'); return finishChore(); }
      GM_setValue('chore', 'vlRun'); GM_setValue('choreTs', Date.now()); GM_setValue('navTs', Date.now());
      return later(rand(2, 5), () => location.reload());
    }
    const cb = w.querySelector('input[data-farm-list-id]');
    const listId = cb ? +cb.getAttribute('data-farm-list-id') : (vget('vlListId', 0) || 0);
    if (!listId) { GM_setValue('vlMissing2@' + DID, Date.now() + 2 * 3600000); setStatus('sąrašo „Kaimai“ numerio nežinau – įdėk ranka vieną taikinį'); return finishChore(); }
    GM_setValue('vlMissing2@' + DID, 0); vset('vlListId', listId);
    if (VL_FULL()) return onVlRunFull(w, listId);
    const now = Date.now(), v = villageXY() || vget('xy', null), raids = jget('raids', {});
    const slots = [...w.querySelectorAll('tr.slot')].map(tr => {
      const m = slotCoord(tr);
      const c = tr.querySelector('input[data-slot-id]');
      const si = tr.querySelector('td.lastRaid .lastRaidState');
      const bi = tr.querySelector('td.lastRaid .lastRaidBounty i');
      return m && c ? { id: +c.getAttribute('data-slot-id'), x: +m[1], y: +m[2], active: !/disabled/.test(tr.className), losses: !!(si && /withLosses|lost|defeat/i.test(si.className)), full: !!(bi && /full|half/.test(bi.className)), lost: !!(si && /lost|defeat/i.test(si.className) && !/withLosses/i.test(si.className)) } : null;
    }).filter(Boolean);
    for (const sl of slots) sl.kind = v ? vlKind({ dist: Math.hypot(sl.x - v.x, sl.y - v.y) }) : 'ei';
    { const all = jget('vlTracked', {}); all[DID] = slots.map(sl => sl.x + '|' + sl.y); jset('vlTracked', all); }
    // nuostoliai sąrašo reidų ženkluose (nauja taisyklė žemiau). IŠIMTIS: maišas PILNAS (ar neseniai nešta ≥ HOT_MIN_LOOT) – pelnas daug didesnis už žuvusių kainą, nestabdom (1 žuvęs EI ir 10 000+ grobio – puiku)
    // v21.59: geltonas ženklas (kai kas žuvo) – dar nereiškia gynėjų: vienas žuvęs EI (bazinė gynyba) normalu, tikslius skaičius įvertina ataskaitų skaitymas (≥ 50 % žuvo, minusinių serija, langas).
    // Čia stabdom TIK: raudonas ženklas (mūšis pralaimėtas) – iškart; geltonas – kai ≥ VL_LOSS_RUN skirtingų siuntimų iš eilės su nuostoliais, o grobis nedidelis (atsarga, jei ataskaitos vėluoja).
    for (const sl of slots) {
      const k = sl.x + '|' + sl.y, r = raids[k];
      if (!sl.losses) { if (r && r.slotLoss) { r.slotLoss = 0; raids[k] = r; } continue; }
      const rr = r || { good: 0, bad: 0 };
      const rich = !sl.lost && (sl.full || (rr.lastRaidTs && now - rr.lastRaidTs < 6 * 3600000 && (rr.lastLoot || 0) >= HOT_MIN_LOOT));   // pelnas daug didesnis už žuvusių kainą – nestabdom
      if (rich) { rr.slotLoss = 0; raids[k] = rr; if (!rr.lastStrong || now - rr.lastStrong > 3600000) log(`Sąrašas „Kaimai“: ${k} – yra nuostolių, bet ${sl.full ? 'maišas pilnas/pusinis' : 'grobis ' + rr.lastLoot} – tęsiam`); continue; }
      if (rr.slotLossFor !== rr.last) { rr.slotLossFor = rr.last; rr.slotLoss = (rr.slotLoss || 0) + 1; }
      if ((sl.lost || rr.slotLoss >= VL_LOSS_RUN) && !(rr.block > now)) { rr.block = now + 3 * 3600000; rr.blockList = rr.block; rr.defTs = 0; rr.slotLoss = 0; log(`Sąrašas „Kaimai“: ${k} – ${sl.lost ? 'mūšis pralaimėtas' : VL_LOSS_RUN + ' siuntimai iš eilės su nuostoliais'}, sustabdyta iki naujos žvalgybos`); }
      raids[k] = rr;
    }
    jset('raids', raids);
    const rt = (d, isLeg) => (2 * d / (isLeg ? FL_SPEED_LEG : FL_SPEED_EI)) * 3600000 + 5 * 60000;
    let avail = GM_getValue('vlAvail', 0) || 0, availLeg = defHome() ? 0 : (GM_getValue('vlAvailLeg', 0) || 0);
    const chosen = [];
    // v21.62: toliau nei VL_LEG_DIST – tik EI (jiems pirmenybė); arčiau – EI, jei jų pakanka VISAM būriui (greitesni), kitaip – legionieriai.
    const due = vlTargets(v, now).filter(f => { const r = raids[f.x + '|' + f.y] || {}; return !(r.last && now < r.last + (r.rate != null ? VL_WAVE_MIN * 60000 : rt(f.dist, f.dist <= VL_LEG_DIST))); });
    const give = (f, kind) => {
      const r = raids[f.x + '|' + f.y] || {}, isLeg = kind === 'leg', n0 = vlUnits(f, kind), have = isLeg ? availLeg : avail, minU = isLeg ? VL_LEG_MIN : RAID_MIN_EI;
      let n = n0;
      if (n > have) { if (have >= Math.max(minU, Math.ceil(n / (hotStock(r, now) ? 3 : 2)))) n = have; else return false; }   // trūksta karių – siunčiam kiek yra, jei bent pusė (karštam – trečdalis; jo įvertis ×1,5 optimistinis)
      if (isLeg) availLeg -= n; else avail -= n;
      chosen.push({ ...f, n, kind });
      return true;
    };
    for (const f of due) if (!f.kinds.includes('leg') || f.dist > VL_LEG_DIST) { if (f.kinds.includes('ei')) give(f, 'ei'); }                       // tolimi (tik EI) – pirmi
    for (const f of due) {
      if (chosen.some(c => c.x === f.x && c.y === f.y)) continue;
      const canEI = f.kinds.includes('ei'), canLeg = f.kinds.includes('leg');
      if (canEI && avail >= vlUnits(f, 'ei')) give(f, 'ei');                    // EI užtenka visam būriui – eina ir artimi
      else if (canLeg && give(f, 'leg')) { /* legionieriai */ }
      else if (canEI) give(f, 'ei');                                            // legionierių nėra – bent dalis EI (pusės taisyklė)
    }
    try {
      const have = new Map(slots.map(sl => [sl.x + '|' + sl.y, sl]));
      const unitsOf = (n, kind) => kind === 'leg' ? ({ t1: n, t2: 0, t3: 0, t4: 0, t5: 0, t6: 0, t7: 0, t8: 0, t9: 0, t10: 0 }) : ({ t1: 0, t2: 0, t3: 0, t4: 0, t5: n, t6: 0, t7: 0, t8: 0, t9: 0, t10: 0 });
      const add = chosen.filter(c => !have.has(c.x + '|' + c.y)).map(c => ({ listId, x: c.x, y: c.y, units: unitsOf(c.n, c.kind), active: true, abandoned: false }));
      // sekimas: dar neįrašyti galimi taikiniai – IŠJUNGTI (įjungiami tik saugūs ir tik jų eilė)
      let extraN = 0;
      if (VL_TRACK && now > (vget('vlTrackNext', 0) || 0) && now > (GM_getValue('vlTrackOff@' + DID, 0) || 0)) {
        const room = Math.min(VL_MAX_SLOTS - slots.length - add.length, FL_ADD_MAX - add.length);
        if (room > 0) {
          const taken = new Set([...have.keys(), ...add.map(a => a.x + '|' + a.y)]);
          const extra = vlCands(v, now).filter(c => !taken.has(c.x + '|' + c.y)).slice(0, room).map(c => ({ listId, x: c.x, y: c.y, units: vlKind(c) === 'leg' ? unitsOf(VL_LEG_MIN, 'leg') : unitsOf(RAID_MIN_EI), active: false, abandoned: false }));
          extraN = extra.length; add.push(...extra);
        }
      }
      if (add.length) {
        try { await flAddSlots(add); }
        catch (e) { if (extraN) { GM_setValue('vlTrackOff@' + DID, Date.now() + 12 * 3600000); log('Sąrašas „Kaimai“: sekimo įrašai nepavyko (' + (e && e.message) + ') – 12 val. nebandysiu'); } throw e; }
        if (extraN) { vset('vlTrackNext', Date.now() + 30 * 60000); log(`Sąrašas „Kaimai“: įrašyta ${extraN} galimų taikinių (išjungti, kol bus saugūs); sąraše dabar ~${slots.length + add.length}`); }
      }
      const pick = new Map(chosen.map(c => [c.x + '|' + c.y, c]));
      const upd = slots.map(sl => { const c = pick.get(sl.x + '|' + sl.y); return { id: sl.id, listId, x: sl.x, y: sl.y, units: c ? unitsOf(c.n, c.kind) : (sl.kind === 'leg' ? unitsOf(VL_LEG_MIN, 'leg') : unitsOf(RAID_MIN_EI)), active: !!c }; });
      if (upd.length) await flApi('PUT', '/api/v1/farm-list/slot?force', { slots: upd });
    } catch (e) { log('Sąrašo „Kaimai“ klaida:', e && e.message); setStatus('sąrašas „Kaimai“: klaida – praleidžiu'); return finishChore(); }
    GM_setValue('raidNote', `${hhmm(now)} ${ownVillageName()}: sąrašas „Kaimai“ – ${chosen.length} taikinių, EI ${chosen.filter(c => c.kind !== 'leg').reduce((a, c) => a + c.n, 0)}, legionierių ${chosen.filter(c => c.kind === 'leg').reduce((a, c) => a + c.n, 0)}`);
    if (!chosen.length) { setStatus('sąrašas „Kaimai“: dabar nėra kur siųsti'); return finishChore(); }
    jset('vlChosen', chosen.map(c => c.x + '|' + c.y));
    GM_setValue('chore', 'vlStart'); GM_setValue('choreTs', Date.now()); GM_setValue('navTs', Date.now());
    later(rand(2, 5), () => location.reload());
  }
  async function onVlStart() {
    GM_setValue('chore', '');
    await sleep(rand(2500, 4500));
    const w = await waitFor(vlWrapper, 12000);
    const startBtn = L => L && [...L.querySelectorAll('button.startFarmList')].find(b => b.offsetParent && !b.disabled && !/disabled/.test(b.className));
    const btn = startBtn(w);
    if (!btn) { setStatus('sąrašas „Kaimai“: mygtuko „Pradžia“ nėra'); return finishChore(); }
    hClick(btn);
    if (VL_FULL()) for (const L of flFindLists(VL_NAME)) { if (L === w) continue; const b2 = startBtn(L); if (b2) { await sleep(rand(1500, 3500)); hClick(b2); log('Sąrašas paleistas:', clean((L.querySelector('.farmListName') || {}).textContent || '').trim(), clean(b2.textContent).trim()); } }   // v22.10: ir „Kaimai 2“…
    { const raids = jget('raids', {}), t = Date.now(); for (const k of jget('vlChosen', [])) { const r = raids[k] || { good: 0, bad: 0 }; r.last = t; raids[k] = r; } jset('raids', raids); }
    vset('vlNext', Date.now() + rand(...(VL_FULL() ? VL_FULL_EVERY : VL_EVERY)) * 60000);                 // kita banga (pilnu režimu ~kas valandą)
    log('Sąrašas „Kaimai“ paleistas:', clean(btn.textContent).trim());
    setStatus(`sąrašas „Kaimai“ paleistas: ${clean(btn.textContent).trim()}`);
    await sleep(rand(2500, 4000));
    finishChore();
  }
  const flWrapper = () => flFindList(FL_NAME);   // v22.08: tas pats patikimas radimas
  // Fermų sąrašo sukūrimas (tas pats kvietimas, kurį daro žaidimo langas „Sukurti sąrašą“): grąžina naujo sąrašo ID
  async function flCreate(name, units) {
    apiGuard('/api/v1/farm-list');
    const r = await gameFetch('/api/v1/farm-list', 'POST', { villageId: +DID, name, defaultUnits: { t1: 0, t2: 0, t3: 0, t4: 0, t5: 0, t6: 0, t7: 0, t8: 0, t9: 0, t10: 0, ...units }, useShip: false, onlyLosses: false });
    if (!r.ok) throw new Error('sąrašo kūrimas ' + r.status);
    const j = await r.json().catch(() => ({}));
    return +(j.id || (j.farmList || {}).id || 0);
  }
  async function flApi(method, url, body) {
    apiGuard(url);
    const r = await gameFetch(url, method, body);
    if (!r.ok) throw new Error('fermų sąrašas ' + r.status);
  }
  // Žaidimo langas „Pridėti taikinį“ siunčia VIENĄ langelį per užklausą (patikrinta kliento kode), su pauze tarp jų, kol žmogus renka kitą taikinį
  const FL_ADD_MAX = 15;
  async function flAddSlots(list, max = FL_ADD_MAX) {
    for (let i = 0; i < list.length && i < max; i++) {
      if (i) await sleep(max > FL_ADD_MAX ? rand(1500, 3500) : rand(3500, 9000));
      await flApi('POST', '/api/v1/farm-list/slot', { slots: [list[i]] });
    }
    return Math.min(list.length, max);
  }
  async function onFlRun() {
    GM_setValue('chore', '');
    await sleep(rand(3000, 5000));
    const w = await waitFor(flWrapper, 12000);
    if (!w) {                                                            // sąrašo nėra – sukuriam patys
      if (Date.now() - (vget('flCreateTs', 0) || 0) < 30 * 60000) { setStatus('sąrašo „Tuscios oazes“ sukurti nepavyko – sukurk ranka'); return finishChore(); }
      vset('flCreateTs', Date.now());
      try { const id = await flCreate('Tuscios oazes', FL_LEG); if (id) vset('flListIdV', id); log('Sukurtas fermų sąrašas „Tuscios oazes“', id); }
      catch (e) { log('Sąrašo „Tuscios oazes“ kūrimo klaida:', e && e.message); setStatus('sąrašo „Tuscios oazes“ sukurti nepavyko – sukurk ranka'); return finishChore(); }
      GM_setValue('chore', 'flRun'); GM_setValue('choreTs', Date.now()); GM_setValue('navTs', Date.now());
      return later(rand(2, 5), () => location.reload());
    }
    const cb = w.querySelector('input[data-farm-list-id]');
    const listId = cb ? +cb.getAttribute('data-farm-list-id') : (vget('flListIdV', 0) || 0);
    if (!listId) { setStatus('fermų sąrašas tuščias – pirmą taikinį pridėk ranka'); return finishChore(); }
    vset('flListIdV', listId);
    const slots = [...w.querySelectorAll('tr.slot')].map(tr => {
      const m = slotCoord(tr);
      const c = tr.querySelector('input[data-slot-id]');
      // paskutinio reido „pilnas grobio maišas“ – oazėje dar liko resursų, verta grįžti iškart
      // „Paskutinis reidas“: i.lastRaidState (attack_won_withoutLosses / …withLosses / lost), i.bounty_full|half|empty_small, laikas „HH:MM:SS“ arba „vakar“
      const lr = tr.querySelector('td.lastRaid');
      const bi = lr && lr.querySelector('.lastRaidBounty i');
      const si = lr && lr.querySelector('.lastRaidState');
      const tt = clean((lr && lr.querySelector('.lastRaidReport .value') || {}).textContent || '').trim();
      const full = !!(bi && /full/.test(bi.className));
      const partial = !!(bi && !/full/.test(bi.className));
      const losses = !!(si && /withLosses|lost|defeat/i.test(si.className));
      let lastT = 0;
      const tm = tt.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
      if (tm) { lastT = gameTs(+tm[1], +tm[2], +(tm[3] || 0)); if (lastT > Date.now() + 60000) lastT -= 86400000; }
      else if (/vakar|yesterday/i.test(tt)) lastT = Date.now() - 20 * 3600000;   // tiksliai nežinoma – laikom senu
      return m && c ? { id: +c.getAttribute('data-slot-id'), x: +m[1], y: +m[2], active: !/disabled/.test(tr.className), full, partial, losses, lastT } : null;
    }).filter(Boolean);
    vset('flKnown', slots.map(s => ({ x: s.x, y: s.y })));            // žemėlapio žingsniui kitą kartą
    const mode = GM_getValue('flMode', 'leg');
    const per = mode === 'ei' ? FL_EI : FL_LEG;
    const units = { t1: 0, t2: 0, t3: 0, t4: 0, t5: 0, t6: 0, t7: 0, t8: 0, t9: 0, t10: 0, ...per };
    const speed = mode === 'ei' ? FL_SPEED_EI : FL_SPEED_LEG;
    const maxDist = mode === 'ei' ? FL_MAX_MIN_EI / 60 * FL_SPEED_EI : FL_MAX_MIN / 60 * FL_SPEED_LEG;
    const modeChanged = GM_getValue('flLastMode', '') !== mode;
    const v = villageXY() || vget('xy', null);
    const now = Date.now();
    // NUOSTOLIŲ SAUGIKLIS: jei pastarųjų 4 val. reidų iš sąrašo ≥25 % baigėsi nuostoliais (gyvūnai) – legionierių oazių reidai 90 min. stabdomi (žaidimo „Paskutinis reidas“ ženklas)
    if (mode === 'leg') {
      const rec = slots.filter(sl => sl.lastT && now - sl.lastT < 4 * 3600000), lostN = rec.filter(sl => sl.losses).length;
      if (rec.length >= 6 && lostN / rec.length >= 0.25) {
        vset('flNext', now + 90 * 60000);
        log(`Oazių reidai sustabdyti 90 min.: pastarąsias 4 val. ${lostN} iš ${rec.length} reidų baigėsi nuostoliais (gyvūnai) – daugiau prarandam nei laimim`);
        setStatus(`oazių reidai pauzėje: ${lostN}/${rec.length} su nuostoliais`);
        return finishChore();
      }
    }
    const uKey = Object.keys(per)[0], base = mode === 'ei' ? per[uKey] : Math.max(per[uKey], legFloor());
    let budget = GM_getValue('flAvail', 0) || 0;                       // kiek karių namie – grupės skirtingo dydžio
    const groups = Math.floor(budget / base);
    const sizes = jget('flSize', {});
    if (!GM_getValue('flSizeX2', false)) { for (const k in sizes) sizes[k].n = Math.min(FL_SIZE_MAX, sizes[k].n * 2); GM_setValue('flSizeX2', true); jset('flSize', sizes); }   // vienkartinis: jau išmoktos grupės ×2
    // grupės dydis kiekvienai oazei pagal PASKUTINĮ reidą: pilnas maišas → ×1,5 (iki FL_SIZE_MAX); mažiau nei pusė → ×0,7 (ne mažiau base)
    const sizeOf = sl => {
      const k = sl.x + '|' + sl.y, cur = sizes[k] || { n: base, t: 0 };
      if (sl.lastT && sl.lastT > (cur.t || 0)) {
        const n = sl.full ? Math.min(FL_SIZE_MAX, Math.max(cur.n + 1, Math.ceil(cur.n * 1.5))) : sl.partial ? Math.max(base, Math.floor(cur.n * 0.7)) : cur.n;
        sizes[k] = { n, t: sl.lastT };
      }
      return mode === 'ei' ? (sizes[k] || cur).n : Math.max(base, (sizes[k] || cur).n);
    };
    const sent = jget('flSent', {}), bad = jget('flBad', {});
    // GROBIS IŠ ATASKAITŲ (tos pačios kaip tiesioginiame režime): paskutinio reido grobis/talpa ir išmoktas oazės atsistatymo greitis → būrio dydis ir lankymo dažnis
    let loot = {}; try { loot = (await lastOasisLoot()) || {}; } catch (e) {}
    const rates = jget('oaRate', {});
    const small = mode === 'ei' ? EI_MIN_SMALL : legSmall();
    const rateOf = k => { const m = rates[k]; return m && m.r != null ? m.r : null; };
    let added = 0, on = 0, off = 0, fullN = 0;
    try {
      // 1) naujos tuščios oazės – iš žemėlapio žingsnio rezultato (pačios žemėlapio čia neskaitom); pridedamos NEAKTYVIOS, į rotaciją įeina nuo kito karto
      const nt = jget('flNewTiles', null);
      if (nt && nt.did === String(DID) && !nt.used && Date.now() - nt.ts < 40 * 60000 && slots.length < FL_MAX_SLOTS) {
        jset('flNewTiles', { ...nt, used: true });
        const have = new Set(slots.map(s => s.x + '|' + s.y));
        const tiles = nt.list.map(o => ({ position: { x: o.x, y: o.y } }));
        const seen = new Set();
        const cands = tiles
          .map(t => ({ x: t.position.x, y: t.position.y, d: Math.hypot(t.position.x - v.x, t.position.y - v.y) }))
          .filter(c => { const k = c.x + '|' + c.y; if (seen.has(k) || have.has(k)) return false; seen.add(k); return c.d <= maxDist; })
          .sort((a, b) => a.d - b.d).slice(0, FL_MAX_SLOTS - slots.length);
        const add = cands.map(c => ({ listId, x: c.x, y: c.y, units, active: false, abandoned: false }));
        if (add.length) { added = await flAddSlots(add); }
      }
      // 2) ROTACIJA: renkamės tiek oazių, kiek turim grupių. Pirmenybė: (a) paskutinis reidas grįžo pilnu maišu,
      //    (b) seniausiai plėšta / dar niekada, (c) arčiau. Praleidžiamos: per toli, kur mūsų kariai dar keliauja, ką tik rastos su gyvūnais.
      const rt = d => (2 * d / speed) * 3600000 + 5 * 60000;           // kelionė ten ir atgal + atsarga
      // nuostoliai paskutiniame reide → 24 val. nepulti; ne pilnas maišas → FL_PARTIAL_COOLDOWN_H val. nepulti (oazė išsemta)
      // v21.71: nuostoliai oazėje jos 24 val. nebeblokuoja (anksčiau: bad[k] = lastT + 24 val.)
      const lastOf = sl => Math.max(sl.lastT || 0, (loot[sl.x + '|' + sl.y] || {}).ts || 0, (sent[sl.x + '|' + sl.y] || {}).t || 0);
      // tikėtinas grobis atvykimo metu; menkai atsistatanti oazė – dar per anksti (kad per vizitą susikauptų bent REVISIT_MIN_HAUL res.); pilnas maišas – tinka iškart
      const expectedOf = sl => { const r = rateOf(sl.k), lr = lastOf(sl); return r == null || !lr ? null : r * ((now - lr) / 3600000 + sl.d / speed); };
      const notDueYet = sl => { const r = rateOf(sl.k), lr = lastOf(sl); return r != null && !!lr && !sl.full && now - lr < revisitH(r) * 3600000; };
      const needOf = sl => { const lk = loot[sl.k], ex = expectedOf(sl); return lk || ex != null ? groupNeed(lk, mode === 'ei', ex) : sizeOf(sl); };
      const elig = slots.map(sl => ({ ...sl, k: sl.x + '|' + sl.y, d: Math.hypot(sl.x - v.x, sl.y - v.y) }))
        .filter(sl => sl.d <= maxDist && !(sent[sl.k] && now < sent[sl.k].t + rt(sl.d)) && !((bad[sl.k] || 0) > now))
        .filter(sl => !(sl.partial && now - lastOf(sl) < FL_PARTIAL_COOLDOWN_H * 3600000) && !notDueYet(sl))
        .sort((a, b) => (b.full - a.full) || (((sent[a.k] || {}).t || 0) - ((sent[b.k] || {}).t || 0)) || (a.d - b.d));
      const chosen = []; let evSkipN = 0;
      let scLeft = OASIS_SCOUT ? Math.max(0, (GM_getValue('flSc', 0) || 0) - OASIS_SCOUT_KEEP) : 0;   // +1 žvalgas kiekvienai eilutei, kol jų užtenka
      for (const sl of elig) {
        if (budget < small) break;
        const farM = legFarN(sl.d, mode !== 'ei');
        let need = Math.max(needOf(sl), farM, mode === 'ei' ? 0 : legFloor());
        if (mode !== 'ei') {                                           // v21.76: pelno modelis – gyvūnai atsikuria kelionės metu
          const ex = expectedOf(sl), lk = loot[sl.k], stock0 = ex != null ? Math.min(OASIS_STOCK_MAX, Math.max(0, ex)) : (lk && lk.got ? Math.max(lk.got, 1200) : 1200), stock = lk && lk.cap && lk.got >= lk.cap ? Math.min(OASIS_STOCK_MAX, Math.max(stock0, Math.round(lk.cap * GROUP_MARGIN))) : stock0;   // pilnas maišas = sandėlis ≥ nunešta → būrys auga (kaip anksčiau ×1,5)
          const ev = oasisEV(stock, sl.d / speed + EV_TILE_AGE_H, legFloor(), Math.min(budget, 300));
          if (!ev) { evSkipN++; continue; }
          need = ev.n;
        }
        if (need > budget) continue;                                   // šiai oazei reikia didesnio būrio nei liko namie – žiūrim kitas
        if (loot[sl.k] && loot[sl.k].lost && now - (loot[sl.k].ts || 0) < LEG_LOSS_SKIP_H * 3600000) continue;   // oazė su nuostoliais – praleidžiam
        let n = need; if (budget - n > 0 && budget - n < EO_MIN_TROOPS) n = budget;   // nepalikti vieno
        await sleep(rand(400, 1100));
        const info = tileCached(sl.x, sl.y, FL_TILE_FRESH_MIN);        // patikra prieš siunčiant: laisva ir be gyvūnų (iš ką tik žemėlapyje perskaityto)
        if (!info) continue;                                           // žemėlapyje dar neperskaityta – šį kartą nesiunčiam
        if (info.free && info.total === 0) { chosen.push({ ...sl, n, sc: scLeft > 0 ? 1 : 0 }); budget -= n; if (scLeft > 0) scLeft--; if (sl.full) fullN++; }
        else bad[sl.k] = now + rand(30, 60) * 60000;                   // gyvūnai/užimta – kurį laiką nebandyti
      }
      jset('flBad', bad);
      jset('flSize', sizes);
      const pick = new Map(chosen.map(c => [c.id, c.n])), scOf = new Map(chosen.map(c => [c.id, c.sc]));
      const upd = slots.filter(sl => pick.has(sl.id) || sl.active || modeChanged)       // parinktos – visada (grupės dydis galėjo pasikeisti)
        .map(sl => ({ id: sl.id, listId, x: sl.x, y: sl.y, units: pick.has(sl.id) ? { ...units, [uKey]: pick.get(sl.id), t4: scOf.get(sl.id) || 0 } : units, active: pick.has(sl.id) }));
      if (upd.length) await flApi('PUT', '/api/v1/farm-list/slot?force', { slots: upd });
      GM_setValue('flLastMode', mode);
      on = chosen.length; off = slots.length - on;
      jset('flChosen', chosen.map(c => ({ k: c.k, n: c.n, r: rateOf(c.k), sc: c.sc })));
      if (mode !== 'ei') log(`Oazių pelno modelis: gyvūnų atsikūrimas ~${regrowRate()} gynybos/val. (ataskaitų ${(jget('oaRegrow', {}) || {}).n || 0}); praleista kaip nepelninga: ${evSkipN}`);
    } catch (e) { log('Fermų sąrašo klaida:', e && e.message); setStatus('fermų sąrašas: klaida – praleidžiu'); return finishChore(); }
    log(`Fermų sąrašas (${mode === 'ei' ? 'EI' : 'legionieriai'}, iki ${maxDist.toFixed(1)} lauk.): karių ${GM_getValue('flAvail', 0) || 0}, parinkta ${on} oazių (pilnu maišu ${fullN}), grupės: ${(jget('flChosen', []) || []).map(c => c.n + (c.r != null ? '(~' + c.r + '/val.)' : '')).join(', ')}, žvalgų ${(jget('flChosen', []) || []).filter(c => c.sc).length}, pridėta naujų ${added}`);
    if (!on) { vset('eoIdleTs', Date.now()); setStatus(`fermų sąrašas: šiuo metu nėra kur siųsti (grupių ${groups})`); return finishChore(); }
    jset('flInfo', { on, off, added, fullN });
    // puslapį perkrauti, kad mygtukas „Pradžia (n)“ matytų pakeitimus, ir tada paleisti
    GM_setValue('chore', 'flStart'); GM_setValue('choreTs', Date.now()); GM_setValue('navTs', Date.now());
    later(rand(2, 5), () => location.reload());
  }
  async function onFlStart() {
    GM_setValue('chore', '');
    await sleep(rand(2500, 4500));
    const w = await waitFor(flWrapper, 12000);
    const btn = w && [...w.querySelectorAll('button.startFarmList')].find(b => b.offsetParent && !b.disabled && !/disabled/.test(b.className));
    if (!btn) { setStatus('fermų sąrašas: mygtuko „Pradžia“ nėra (kariai išėję?)'); return finishChore(); }
    hClick(btn);
    { const sent = jget('flSent', {}), t = Date.now(); for (const c of jget('flChosen', [])) sent[c.k] = { t }; jset('flSent', sent); }
    const fi = jget('flInfo', { on: 0, off: 0 });
    log('Fermų sąrašas paleistas:', clean(btn.textContent).trim());
    setStatus(`fermų sąrašas paleistas: ${clean(btn.textContent).trim()}` + (fi.fullN ? ` (iš jų ${fi.fullN} – pakartotinai, buvo pilnas maišas)` : ''));
    await sleep(rand(2500, 4000));
    finishChore();
  }

  // ---- Resursų papildymas GRANDINE: 1 kaimas remia 2-ą, 2-as – 3-ią ir t. t. (kaimai pagal įkūrimo eilę).
  //      Rėmimas sustoja, kai remiamo kaimo resursų laukai (be grūdų, vidutiniškai) pasiveja rėmėją arba pasiekia 10 ----
  const avgFieldsNC = () => { const f = readFields(document).filter(x => x.gid !== 4); return f.length ? f.reduce((a, x) => a + effLvl(x), 0) / f.length : 0; };
  function postSupplyNeed() {
    if (!SUPPLY) return;
    const f = readFields(document).filter(x => x.gid !== 4);
    if (!f.length) return;
    const avg = avgFieldsNC();
    { const a = jget('villAvgF', {}); a[DID] = { avg, ts: Date.now() }; jset('villAvgF', a); }   // kiekvieno kaimo laukų vidurkis – grandinės palyginimui
    const needs = jget('supplyNeeds', {});
    const vs = allVillages(), i = vs.indexOf(String(DID));
    const lv = vget('blv', {}) || {};
    const push = SUPPLY_PUSH && [5, 6, 7].some(g => (lv[g] || 0) >= 1) && f.some(x => effLvl(x) < 10);   // laukų spurtas (žr. SUPPLY_PUSH)
    if (!push && (i <= 0 || f.every(x => x.lvl >= 10))) { if (needs[DID]) { delete needs[DID]; jset('supplyNeeds', needs); } return; }
    const st = stockInfo(), v = villageXY();
    if (!v || !st.cw) return;
    const lo = push ? PUSH_BELOW : SUPPLY_BELOW, tg = push ? PUSH_TARGET : SUPPLY_TARGET;
    const need = (push ? [0, 1, 2, 3] : [0, 1, 2]).map(k => st.r[k] < lo ? Math.max(0, Math.round(tg * (k < 3 ? st.cw : st.cg) - st.have[k])) : 0);
    if (need.some(n => n > 0)) needs[DID] = { x: v.x, y: v.y, need, avg, push, ts: Date.now() };
    else delete needs[DID];
    jset('supplyNeeds', needs);
  }
  // ---- Slėptuvės griovimas: plano pastatui nėra laisvos vietos – Gyvenamajame pastate (≥10) griaunama žemiausio lygio slėptuvė
  //      (po vieną lygį; tik žalias „Nugriauti“, auksinio „Visiškai sugriauti“ – niekada) ----
  // v22.24: PERTEKLINIAI SANDĖLIAI / KLĖTYS: kaime kelios to paties tipo (pvz. 5 sandėliai) užima vietas plano pastatams – paliekamas AUKŠČIAUSIO lygio, kiti
  //         griaunami (žemiausio lygio pirmiausia; pradėtas griauti – iki galo). Sandėliai pirma, klėtys tik kai perteklinių sandėlių nebelieka. Veikia ir DEF kaimuose.
  // v22.35: griaunama vieta – kol joje dar stovi tas pats pastatas, statybos jo NEkelia atgal (kitaip DEF slėptuvių „iki 10“ taisyklė ją vėl pakeltų)
  function demoActiveSlot() {
    const d = vget('demoSlot', null); if (!d) return 0;
    const slot = typeof d === 'object' ? d.slot : +d, gid = typeof d === 'object' ? d.gid : 0, ts = typeof d === 'object' ? d.ts || 0 : 0;
    if (ts && Date.now() - ts > 24 * 3600000) return 0;                       // senas įrašas
    if (gid === 10 || gid === 11) { vset('demoSlot', null); return 0; }      // v22.91: sandėlis / klėtis nebegriaunami – senas įrašas išvalomas (kad planas galėtų jį vėl kelti)
    const bs = vget('bslots', []) || [], cur = bs.find(x => x[0] === slot);
    if (!cur || (gid && cur[1] !== gid)) return 0;                            // jau nugriauta (ar ten kitas pastatas)
    return slot;
  }
  function demoExtraStorage() {
    const bs = vget('bslots', []) || [], keepDemo = demoActiveSlot();
    for (const g of [23]) {                                               // v22.91: SANDĖLIAI / KLĖTYS NIEKADA NEGRIAUNAMI (gyvai 09.12: Ligoninei trūko vietos x kaime → griovė 20 lyg. sandėlį). Tik slėptuvės.
      const keepN = g === 23 ? (ROLE === 'RESOURCE' ? (CRANNY_N.RESOURCE || 4) : 99) : 1;   // v22.35: DEF kaime – slėptuvės virš 4 (paliekamos 4 aukščiausios)
      const m = bs.filter(x => x[1] === g && x[0] > 18).sort((a, b) => (b[2] + b[3]) - (a[2] + a[3]) || a[0] - b[0]);
      const ex = m.slice(keepN).filter(x => !x[3]);                               // ne tie, kuriuos paliekam, ir ne tas, kuris dabar statomas
      if (!ex.length) continue;
      const pick = ex.find(x => x[0] === keepDemo) || ex.sort((a, b) => a[2] - b[2] || a[0] - b[0])[0];
      return { slot: pick[0], gid: g, lvl: pick[2], total: m.length };
    }
    return null;
  }
  function demolishChore() {
    if (Date.now() - (vget('needSlot', 0) || 0) > 30 * 60000) return false;   // vietos trūko neseniai
    if (Date.now() < (vget('demNext', 0) || 0)) return false;
    if (((vget('blv', {}) || {})[15] || 0) < 10) return false;                  // griauti leidžia tik Gyvenamasis 10
    const ex = demoExtraStorage();
    if (ex) {
      vset('demNext', Date.now() + rand(8, 15) * 60000);
      const nm = ex.gid === 10 ? 'sandėlis' : ex.gid === 11 ? 'klėtis' : 'slėptuvė';
      vset('demoTarget', { slot: ex.slot, expect: ex.gid === 10 ? 'Sandėlis|Warehouse' : ex.gid === 11 ? 'Klėtis|Granary' : 'Slėptuvė|Cranny' }); vset('demoSlot', { slot: ex.slot, gid: ex.gid, ts: Date.now() });
      log(`Perteklinė ${nm} (vieta ${ex.slot}, ${ex.lvl} lvl; kaime tokių ${ex.total}) griaunama – nėra vietos plano pastatui`);
      startChore('demolish', '/build.php?gid=15');
      return true;
    }
    // v22.92: ir DEF kaimuose – slėptuvė yra mažiausios svarbos pastatas: kai plano pastatui nėra vietos, griaunama žemiausia slėptuvė
    if (!((vget('blv', {}) || {})[23])) return false;                            // slėptuvių nėra
    vset('demNext', Date.now() + rand(8, 15) * 60000);
    startChore('demolish', '/build.php?gid=15');
    return true;
  }
  // v22.46: GRIOVIMO LAIKAS – Gyvenamojo pastato puslapyje (kiekvieną kartą jį atidarius, ir po „Nugriauti“) perskaitomas likęs griovimo laikas:
  //         kitas griovimo žingsnis planuojamas IŠKART jam pasibaigus, o kaimas pažymimas kaip „statyba baigsis tada“ – skriptas grįžta laiku.
  //         Anksčiau kitas žingsnis buvo planuojamas aklai (užsakymui 4–7 min., perteklinėms slėptuvėms 8–15 min.), o kaimas lankytas tik įprastu ratu (iki 30 min.)
  function noteDemolish() {
    try {
      const sel = document.querySelector('select#demolish'), btn = document.querySelector('button#btn_demolish');
      if (!sel && !btn) return;
      const secs = [...document.querySelectorAll('.timer')]
        .filter(t => /griaun|nugriau|demoli|abriss/i.test(clean((t.closest('tr') || t.closest('table') || t.parentElement || {}).textContent || '')))   // tik griovimo eilutė (ne statybos, ne serverio laikrodis)
        .map(t => parseInt(t.getAttribute('value'), 10)).filter(v => v > 0 && v < 7 * 86400);
      const now = Date.now();
      if (secs.length) {
        const at = now + Math.min(...secs) * 1000 + rand(5, 25) * 1000;
        vset('demNext', at); vset('demoNext', at);
        const bd = jget('bDue', {}) || {}; bd[DID] = Math.max(+bd[DID] || 0, at); jset('bDue', bd);
        if (Math.abs((vget('demLogAt', 0) || 0) - at) > 60000) { vset('demLogAt', at); log(`Griovimas baigsis po ${Math.round(Math.min(...secs) / 60)} min. – kitas žingsnis tada`); }
      } else if (btn && !btn.disabled) { vset('demNext', 0); vset('demoNext', 0); }   // niekas negriaunama – galima iškart
      else if (btn && btn.disabled) { const at = now + 2 * 60000; vset('demNext', at); vset('demoNext', at); }   // griaunama, bet laiko nematyti – kitas bandymas po 2 min.
    } catch (e) {}
  }
  async function onDemolish() {
    GM_setValue('chore', '');
    await sleep(rand(2500, 4500));
    const sel = document.querySelector('select#demolish');
    const btn = document.querySelector('button#btn_demolish');
    if (!sel || !btn || btn.disabled) { setStatus('griovimas: dabar negalima (jau griaunama?)'); return finishChore(); }
    const dt = vget('demoTarget', null); vset('demoTarget', null);
    if (dt && dt.slot) {                                                      // TAVO UŽSAKYMAS: griauti konkretų pastatą
      const o = [...sel.options].find(x => String(x.value) === String(dt.slot) || new RegExp('^\\s*' + dt.slot + '\\.').test(clean(x.textContent)));
      if (!o) { setStatus(`griovimas: vietos ${dt.slot} sąraše nėra`); log('Griovimas: vietos', dt.slot, 'nerasta pasirinkime'); return finishChore(); }
      if (dt.expect && !new RegExp(dt.expect, 'i').test(clean(o.textContent))) { setStatus(`griovimas: vietoje ${dt.slot} jau kitas pastatas – negriaunu`); log('Griovimas atšauktas: vietoje', dt.slot, 'yra', clean(o.textContent).trim(), '(tikėtasi', dt.expect + ')'); return finishChore(); }
      sel.value = o.value; sel.dispatchEvent(new Event('change', { bubbles: true }));
      await sleep(rand(800, 1600));
      log('Griaunama pagal užsakymą:', clean(o.textContent).trim());
      setStatus(`griaunama (užsakymas): ${clean(o.textContent).trim()}`);
      GM_setValue('demoClickTs', Date.now());                              // v22.47: po paspaudimo puslapis persikrauna – žr. maršrutizatorių
      hClick(btn); await sleep(rand(2000, 3000)); noteDemolish();
      return finishChore();
    }
    const cr = [...sel.options].map(o => ({ v: o.value, t: clean(o.textContent).trim() }))
      .filter(o => /Slėptuvė|Cranny/i.test(o.t)).map(o => ({ ...o, lvl: +((o.t.match(/(\d+)\s*$/) || [])[1] || 0) }))
      .sort((a, b) => a.lvl - b.lvl);
    if (!cr.length) { setStatus('griovimas: slėptuvių nėra'); return finishChore(); }
    sel.value = cr[0].v; sel.dispatchEvent(new Event('change', { bubbles: true }));
    await sleep(rand(800, 1600));
    vset('crannyDropped', true);                                              // šiame kaime slėptuvės nebeatstatomos (ir plano žingsnis praleidžiamas)
    log('Griaunama slėptuvė (vietos trūksta plano pastatui):', cr[0].t);
    setStatus(`griaunama: ${cr[0].t} (reikia vietos plano pastatui)`);
    GM_setValue('demoClickTs', Date.now());
    hClick(btn);
    await sleep(rand(2000, 3000)); noteDemolish();
    finishChore();
  }
  // ---- TURGUS: kas ką siunčia. Nustatymai „Turgus“ lange (GM mktCfg):
  //  prio – kaimas, į kurį VISI kiti (režimas „Auto“) siunčia perteklių; v[did] – kaimo režimas: auto / off / manual (į pasirinktą kaimą), keep % – kiek palikti sau ----
  const ownVillageList = () => [...document.querySelectorAll('#sidebarBoxVillageList .listEntry.village')].map(e => {
    const m = clean((e.querySelector('.coordinatesGrid, .coordinates') || {}).textContent || '').replace(/\u2212/g, '-').match(/(-?\d+)\s*\|\s*(-?\d+)/);
    return { did: e.getAttribute('data-did'), name: clean((e.querySelector('.name') || {}).textContent || '').trim(), x: m ? +m[1] : null, y: m ? +m[2] : null };
  }).filter(v => v.did);
  const attackSoon = (did, min) => { const t = (jget('incoming', {}) || {})[did]; return !!(t && t - Date.now() < min * 60000 && t > Date.now() - 5 * 60000); };
  function noteStock() {                                                   // kiekvieno kaimo sandėlio būklė (+ valandinė gamyba) – gavėjo vietai apskaičiuoti
    const st = stockInfo(); if (!st.cw) return;
    const a = jget('villStock', {}), prev = a[DID] || {};
    const pr = [...document.querySelectorAll('#production .num')].map(e => parseInt(clean(e.textContent).replace(/[^\d-]/g, ''), 10) || 0);
    a[DID] = { have: st.have, cw: st.cw, cg: st.cg, ts: Date.now(), prod: pr.length >= 4 ? pr.slice(0, 4) : prev.prod || null }; jset('villStock', a);
  }
  // KIEK GAVĖJAS DAR PRIIMS (iki fill dalies sandėlio), kad niekas nebėgtų per kraštus:
  //  paskutinė jo sandėlio būklė + jo gamyba nuo tada + visi siuntiniai, kurie tuo metu dar nebuvo atvykę (pakeliui).
  //  Pirklio greitis imamas lėčiausias (16 lauk./val.) – siuntinys „pakeliui“ laikomas ilgiau, t.y. saugiau. Seni duomenys – null (nesiųsti aklai)
  const MERCH_SPEED = 16;
  function destRoom(dest, fill, maxAgeMin) {
    const t = (jget('villStock', {}) || {})[String(dest)], now = Date.now();
    if (!t || !t.cw || now - t.ts > maxAgeMin * 60000) return null;
    const vs = ownVillageList(), b = vs.find(v => v.did === String(dest)), way = [0, 0, 0, 0];
    for (const e of jget('sentLog', [])) {
      if (e.to !== String(dest)) continue;
      const f = vs.find(v => v.did === e.from), dist = f && b && f.x !== null && b.x !== null ? Math.hypot(f.x - b.x, f.y - b.y) : 30;
      if (e.ts + (dist / MERCH_SPEED) * 3600000 + 5 * 60000 > t.ts) e.amt.forEach((x, i) => (way[i] += x || 0));   // dar nebuvo atvykęs, kai matėm sandėlį
    }
    const h = (now - t.ts) / 3600000, prod = t.prod || [0, 0, 0, 0];
    return [0, 1, 2, 3].map(k => { const cap = k < 3 ? t.cw : t.cg, est = Math.min(cap, t.have[k] + Math.max(0, prod[k] || 0) * h); return Math.max(0, Math.floor(fill * cap - est - way[k])); });
  }
  // ---- NAUJO KAIMO SPURTAS (žr. NEWV): kuris kaimas naujas, rėmėjo siuntimas ir naujo kaimo „pasikvietimas“ ----
  function noteBorn() {                                                     // kada kiekvienas kaimas pirmą kartą pamatytas (naujas = ne iš ankstesnio sąrašo)
    try {
      const vs = allVillages(); if (vs.length < 2) return;
      const b = jget('vBorn', null), now = Date.now();
      if (!b) {                                                             // pirmas paleidimas: naujausias kaimas laikomas naujai įkurtu, jei jo laukai dar žemi (vid. < 3) ar duomenų nėra
        const nb = {}; vs.forEach(v => (nb[v] = 0));
        const nw = vs[vs.length - 1], a = (jget('villAvgF', {}) || {})[nw];
        if (!a || a.avg < 3) nb[nw] = now;
        jset('vBorn', nb); return;
      }
      let ch = false; for (const v of vs) if (!(v in b)) { b[v] = now; ch = true; }
      if (ch) jset('vBorn', b);
    } catch (e) {}
  }
  function newvInfo() {                                                     // { did, ts } – jei naujausias kaimas dar „spurto“ laikotarpyje
    if (!NEWV || !GM_getValue('buildOn', true)) return null;
    const vs = allVillages(); if (vs.length < 2) return null;
    const did = vs[vs.length - 1], t = (jget('vBorn', {}) || {})[did];
    if (!t || Date.now() - t > NEWV_H * 3600000) return null;
    if (GM_getValue('planDoneTs@' + did, 0)) return null;                    // planas jau įvykdytas – spurtas nebereikalingas
    return { did, ts: t };
  }
  const newvActive = did => { const n = newvInfo(); return !!n && n.did === String(did); };
  // v22.59: mažos gyvenvietės (≤ SMALL_VIL_POP gyventojų) tikrinamos maždaug kas SMALL_VIL_MIN min. – jose statybos trumpos, eilė greit ištuštėja
  const SMALL_VIL_POP = 300, SMALL_VIL_MIN = 3;
  const smallVil = did => { const p = villPopOf(did); return p > 0 && p <= SMALL_VIL_POP; };
  // v22.62: visiškai pastatytas (planas įvykdytas) ne karinis kaimas – jame tik kariai ir resursų siuntimas, užtenka užsukti kas ~2 val.
  const BUILT_VIL_MIN = 120, BV_STAY_MAX = 8;
  const roundPick = vs => { const vl = jget('vLast', {}) || {}, now = Date.now(); return vs.filter(v => !builtVil(v) || now - (+vl[v] || 0) > BUILT_VIL_MIN * 60000 * 0.75); };   // ratuose pastatyti kaimai – tik kai jau metas
  const builtVil = did => !MILITARY_ROLES.includes(roleOf(did)) && Date.now() - (GM_getValue('planDoneTs@' + did, 0) || 0) < 4 * 3600000 && !(jget('incoming', {}) || {})[did];
  const villPopOf = did => { const c = jget('villPop', null), p = (c && c.p) || {}; return Math.max(+p[did] || 0, +GM_getValue('popSeen@' + did, 0) || 0); };
  const visitMax = did => {
    if (newvActive(did)) return NEWV_VISIT_MIN;
    if (smallVil(did)) return SMALL_VIL_MIN;
    if (builtVil(did)) return BUILT_VIL_MIN;
    return VISIT_MAX_MIN[roleOf(did)] || 30;
  };
  // Naujas kaimas (esu jame): trūksta žaliavų → kuris kitas kaimas turi daugiausiai atiduoti? (pagal paskutinius jų sandėlio duomenis ≤ 45 min.)
  function newvPullTarget() {
    const nv = newvInfo(); if (!nv || nv.did !== String(DID) || mktNoSend()) return null;
    const now = Date.now(); if (now < (GM_getValue('newvPullNext', 0) || 0)) return null;
    noteStock();
    const st = stockInfo(); if (!st.cw) return null;
    if (Math.min(st.r[0], st.r[1], st.r[2]) >= NEWV_BELOW) return null;
    const room = destRoom(nv.did, NEWV_FILL, 15);
    if (!room || room[0] + room[1] + room[2] < NEWV_MIN) return null;
    const vst = jget('villStock', {}) || {}; let best = null;
    for (const v of ownVillageList()) {
      if (v.did === nv.did || attackSoon(v.did, 60)) continue;
      const t = vst[v.did]; if (!t || !t.cw || now - t.ts > 45 * 60000) continue;
      const sur = [0, 1, 2].reduce((a, k) => a + Math.max(0, Math.min(room[k], Math.floor(t.have[k] - NEWV_DONOR_KEEP * t.cw))), 0);
      if (sur >= NEWV_MIN && (!best || sur > best.sur)) best = { did: v.did, sur };
    }
    if (!best) return null;
    GM_setValue('newvPullNext', now + NEWV_PULL_EVERY * 60000);
    log(`Naujo kaimo spurtas: trūksta žaliavų (${st.have.slice(0, 3).join('/')} iš ${st.cw}) – einu pas #${best.did} (gali duoti ~${best.sur})`);
    return best.did;
  }
  // Rėmėjas (esu NE naujame kaime): iškart siunčia į naują kaimą, kiek jis priims (iki NEWV_FILL, įskaitant pakeliui esančius siuntinius)
  function newvDonate() {
    const nv = newvInfo(); if (!nv || nv.did === String(DID) || mktNoSend()) return false;
    const now = Date.now(); if (now < (vget('newvSendNext', 0) || 0)) return false;
    const mc = (jget('mktCfg', {}).v || {})[DID] || {};
    if (mc.mode === 'off') return false;                                    // „Nesiųsti“ lange „Turgus“ – gerbiam
    if (attackSoon(nv.did, 60) || attackInMin() < 30) return false;         // naujam ar šiam kaimui artėja puolimas – ne iki to
    const tv = ownVillageList().find(v => v.did === nv.did); if (!tv || tv.x === null) return false;
    const st = stockInfo(); if (!st.cw) return false;
    noteStock();
    const room = destRoom(nv.did, NEWV_FILL, 20);
    vset('newvSendNext', now + rand(...NEWV_DONOR_EVERY) * 60000);
    if (!room) { setStatus('naujo kaimo spurtas: jo sandėlio duomenys seni – laukiu'); return false; }
    const tres = trainReserve();
    const send = [0, 1, 2, 3].map(k => Math.max(0, Math.min(room[k], Math.floor(st.have[k] - Math.max(tres[k] || 0, (k < 3 ? NEWV_DONOR_KEEP : 0.5) * (k < 3 ? st.cw : st.cg))))));
    if (send[0] + send[1] + send[2] + send[3] < NEWV_MIN) return false;
    log(`Naujo kaimo spurtas: siunčiu į „${tv.name}“ ${send.join('/')} (palieku ≥ ${Math.round(NEWV_DONOR_KEEP * 100)} % sandėlio)`);
    setStatus(`naujo kaimo spurtas: siunčiu į „${tv.name}“ ${send.join('/')}`);
    jset('supplyPlan', { did: nv.did, x: tv.x, y: tv.y, send: send.slice(0, 3), crop: send[3], route: true });
    startChoreFast('supply', '/build.php?gid=17&t=5');
    return true;
  }
  // ---- SIUNTIMO UŽSAKYMAI (lange „Turgus“): iš kaimo A į kaimą B tiksliai nurodytas kiekis; vieną kartą arba kas N val.
  //      Jei dabar tiek nėra ar netelpa į prekeivius – siunčiama, kiek galima, likutis – kitą kartą ----
  const shipOrders = () => jget('shipOrders', []) || [];
  function shipOrderChore() {
    const now = Date.now(), list = shipOrders();
    const o = list.find(x => x.from === String(DID) && (x.next || 0) <= now && x.left.some(v => v > 0));
    if (!o || now < (vget('shipNext', 0) || 0)) return false;
    const tv = ownVillageList().find(v => v.did === String(o.to));
    if (!tv || tv.x === null) return false;
    if (attackSoon(String(o.to), 60)) { setStatus(`siuntimo užsakymas: į „${tv.name}“ artėja puolimas – palauksiu`); return false; }
    const st = stockInfo(); if (!st.cw) return false;
    const can = o.left.map((l, k) => Math.max(0, Math.min(l, Math.floor(st.have[k]))));
    if (can.reduce((a, b) => a + b, 0) < Math.min(SUPPLY_MIN, o.left.reduce((a, b) => a + b, 0))) { vset('shipNext', now + rand(10, 20) * 60000); setStatus(`siuntimo užsakymas → „${tv.name}“: dar trūksta resursų`); return false; }
    vset('shipNext', now + rand(3, 6) * 60000);
    log(`Siuntimo užsakymas → „${tv.name}“: ${can.join('/')} (liko užsakyme ${o.left.join('/')})`);
    jset('supplyPlan', { did: String(o.to), x: tv.x, y: tv.y, send: can.slice(0, 3), crop: can[3], route: true, ord: o.id });
    startChore('supply', '/build.php?gid=17&t=5');
    return true;
  }
  function shipOrderSent(id, sent) {
    const list = shipOrders(), o = list.find(x => x.id === id); if (!o) return;
    o.left = o.left.map((l, k) => Math.max(0, l - (sent[k] || 0)));
    if (o.left.every(v => v <= 0)) {
      if (o.every > 0) { o.left = [...o.amt]; o.next = Date.now() + o.every * 3600000; log('Siuntimo užsakymas įvykdytas, kartosis po', o.every, 'val.'); }
      else { list.splice(list.indexOf(o), 1); log('Siuntimo užsakymas įvykdytas ir pašalintas'); }
    }
    jset('shipOrders', list);
  }
  const MKT_OVER_PCT = 0.5;          // sandėlis virš 50 %, o kaime nėra ką statyti – perteklius siunčiamas ir iš atsargų
  const MKT_BUD_CAP_H = 6;           // siuntimui skirta gamybos dalis kaupiama daugiausia tiek valandų
  function routeSend(dest, my, mc) {
    const now = Date.now();
    const tv = ownVillageList().find(v => v.did === String(dest));
    if (!tv || tv.x === null || String(dest) === String(DID)) return false;
    if (attackSoon(String(dest), 60)) { setStatus(`turgus: į „${tv.name}“ artėja puolimas – nesiunčiu`); return false; }
    const fill = Math.min(100, Math.max(10, +mc.fill || 90)) / 100;
    const room = destRoom(dest, fill, 120);
    if (!room) { setStatus(`turgus → „${tv.name}“: jo sandėlio duomenys seni – laukiu, kol skriptas jį aplankys`); return false; }
    const st = stockInfo(); if (!st.cw) return false;
    const keep = Math.max(0, Math.min(100, my.keep ?? 0)) / 100, keepC = Math.max(0, Math.min(100, my.keepCrop ?? 10)) / 100;
    // „Palikti sau %“ – nuo VALANDINĖS GAMYBOS: kaimas pasilieka tiek % to, ką prigamina, likusi gamybos dalis kaupiasi siuntimui
    const prod = [...document.querySelectorAll('#production .num')].map(e => parseInt(clean(e.textContent).replace(/[^\d-]/g, ''), 10) || 0);
    if (prod.length < 4) return false;
    const share = [1 - keep, 1 - keep, 1 - keep, my.crop === false ? 0 : 1 - keepC];
    const b = vget('mktBud', null) || { r: [0, 0, 0, 0], ts: now };
    const h = Math.max(0, Math.min(now - (b.ts || now), MKT_BUD_CAP_H * 3600000)) / 3600000;
    b.r = b.r.map((v, k) => Math.min(v + Math.max(0, prod[k]) * share[k] * h, Math.max(0, prod[k]) * share[k] * MKT_BUD_CAP_H)); b.ts = now; vset('mktBud', b);
    const tres = trainReserve();                                             // rezervo kariams neliečiam
    // APSAUGA: sandėlis > MKT_OVER_PCT, o kaimas dabar nieko nestato (ir rezervas kariams jau atidėtas) – perteklius virš ribos irgi siunčiamas
    const idle = now - (vget('bIdleTs', 0) || 0) < 15 * 60000;
    const over = k => idle && (k < 3 || my.crop !== false) ? Math.max(0, Math.floor(st.have[k] - MKT_OVER_PCT * (k < 3 ? st.cw : st.cg) - tres[k])) : 0;
    const can = k => Math.max(0, Math.min(room[k], Math.max(Math.floor(b.r[k]), over(k)), Math.floor(st.have[k] - tres[k])));
    const send = [0, 1, 2].map(can);
    const crop = my.crop === false ? 0 : can(3);
    if (send.reduce((a, x) => a + x, 0) + crop < SUPPLY_MIN) { setStatus(`turgus → „${tv.name}“: kaupiama siuntimui ${b.r.map(Math.round).join('/')} (gamybos dalis)`); return false; }
    vset('supplyNext', now + rand(...SUPPLY_EVERY) * 60000);
    log(`Turgus: ${my.mode === 'manual' ? 'rankinis' : 'prioritetas'} → „${tv.name}“ ${send.join('/')} + grūdai ${crop}`);
    jset('supplyPlan', { did: String(dest), x: tv.x, y: tv.y, send, crop, route: true, bud: true });
    startChore('supply', '/build.php?gid=17&t=5');
    return true;
  }
  function showHero() {
    const old = document.getElementById('abHero'); if (old) { old.remove(); return; }
    const c = hc(), om = GM_getValue('oasisMode', 'on'), hh = GM_getValue('heroHealth', null);
    const box = document.createElement('div'); box.id = 'abHero';
    box.style.cssText = 'position:fixed;top:60px;left:50%;transform:translateX(-50%);z-index:100000;background:#fffaf0;color:#222;border:2px solid #7a4;border-radius:8px;padding:10px;max-height:80vh;overflow:auto;font:12px sans-serif;box-shadow:0 4px 20px rgba(0,0,0,.4);min-width:430px';
    const row = (lbl, inp) => `<tr style="border-top:1px solid #dde"><td style="padding:4px">${lbl}</td><td style="padding:4px">${inp}</td></tr>`;
    const numI = (id, v) => `<input id="${id}" type="number" min="0" max="100" value="${v}" style="width:55px"> %`;
    const chk = (id, v) => `<input id="${id}" type="checkbox"${v ? ' checked' : ''}>`;
    box.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px"><b>Karžygio nustatymai</b><button id="abHeroX" style="border:0;background:#7a4;color:#fff;border-radius:4px;padding:2px 8px;cursor:pointer">✕</button></div>
      <div style="color:#555;margin-bottom:6px">Dabartinė sveikata: ${hh === null ? 'nežinoma' : Math.round(hh) + ' %'} · Herojus niekada neišeina, kai į jo kaimą artėja puolimas.</div>
      <table style="border-collapse:collapse;width:100%">
      ${row('Oazių puolimas', `<select id="hcOm">${[['on', 'Įjungtas'], ['test', 'Bandymas'], ['off', 'Išjungtas']].map(([v, t]) => `<option value="${v}"${om === v ? ' selected' : ''}>${t}</option>`).join('')}</select>`)}
      ${row('Pulti oazes tik kai sveikata ≥', numI('hcOMin', c.oasisMin))}
      ${row('Po kovos turi likti bent', numI('hcOKeep', c.oasisKeep))}
      ${row('Didžiausias nuostolis vienoje kovoje', numI('hcOLoss', c.oasisMaxLoss))}
      ${row('Nuotykiai', chk('hcAdv', c.adv) + ' tik kai sveikata ≥ ' + numI('hcAMin', c.advMin))}
      ${row('Eina kartu su EI į „valymo“ puolimus', chk('hcClr', c.clear))}
      ${row('Siunčiamas ginti kito puolamo kaimo (su gynėjais)', chk('hcDef', c.defHelp))}
      ${row('1 % herojaus sveikatos vertė (kiek EI siųsti su herojumi į oazę)', `<input id="hcHpV" type="number" min="0" max="5000" value="${c.hpValue}" style="width:65px"> resursų`)}
      </table>
      <div style="margin-top:8px"><button id="abHeroS" style="padding:3px 10px;background:#7a4;color:#fff;border:0;border-radius:4px;cursor:pointer">Išsaugoti</button></div>`;
    document.body.appendChild(box);
    document.getElementById('abHeroX').onclick = () => box.remove();
    document.getElementById('abHeroS').onclick = () => {
      const v = id => Math.max(0, Math.min(100, parseInt(document.getElementById(id).value, 10) || 0));
      const nc = { oasisMin: v('hcOMin'), oasisKeep: v('hcOKeep'), oasisMaxLoss: v('hcOLoss'), advMin: v('hcAMin'), adv: document.getElementById('hcAdv').checked, clear: document.getElementById('hcClr').checked, defHelp: document.getElementById('hcDef').checked, hpValue: Math.max(0, Math.min(5000, parseInt(document.getElementById('hcHpV').value, 10) || 0)) };
      jset('heroCfg', nc); GM_setValue('oasisMode', document.getElementById('hcOm').value); GM_setValue('oasisNext', 0);
      log('Karžygio nustatymai:', JSON.stringify(nc), 'oazės:', GM_getValue('oasisMode'));
      box.remove(); location.reload();
    };
  }
  // ---- TAVO STATYBŲ UŽSAKYMAI (langas „Statybų užsakymai“): pirmiau už planą, vykdomi ir karo režime ----
  // { did: [ { id, type: 'up'|'new'|'demo', slot, gid, to } ] }
  const BNAME = { 1: 'Medžio kirtavietė', 2: 'Molio karjeras', 3: 'Geležies kasykla', 4: 'Grūdų laukas', 5: 'Lentpjūvė', 6: 'Plytinė', 7: 'Liejykla', 8: 'Malūnas', 9: 'Kepykla', 10: 'Sandėlis', 11: 'Klėtis', 13: 'Kalvė', 14: 'Arena', 15: 'Gyvenamasis pastatas', 16: 'Susibūrimo vieta', 17: 'Turgavietė', 18: 'Ambasada', 19: 'Kareivinės', 20: 'Arklidės', 21: 'Dirbtuvės', 22: 'Akademija', 23: 'Slėptuvė', 24: 'Rotušė', 25: 'Rezidencija', 26: 'Valdovų rūmai', 27: 'Iždinė', 28: 'Prekybos rūmai', 31: 'Mūrinė siena', 34: 'Akmentašys', 29: 'Didžiosios kareivinės', 30: 'Didžioji arklidė', 37: 'Karžygio namai', 38: 'Didysis sandėlis', 39: 'Didžioji klėtis', 41: 'Arklių girdykla', 46: 'Ligoninė' };
  const BCAT = { 5: 3, 6: 3, 7: 3, 8: 3, 9: 3, 10: 1, 11: 1, 13: 2, 14: 2, 15: 1, 16: 2, 17: 1, 18: 1, 19: 2, 20: 2, 21: 2, 22: 2, 23: 1, 24: 1, 25: 1, 26: 1, 27: 1, 28: 1, 29: 2, 30: 2, 31: 2, 34: 1, 37: 2, 38: 1, 39: 1, 41: 1, 46: 2 };   // kategorijos – kaip žaidimo „Statyti naują pastatą“ skirtukuose (patikrinta)
  const MULTI_GIDS = [10, 11, 23, 38, 39];   // gali būti keli tame pačiame kaime
  // Ką ŠIAME kaime dar galima statyti – žaidimo „Statyti naują pastatą“ sąrašas (galima dabar + „greitai galėsite“), be naršymo, kas ~6 val.
  async function canBuildScan() {
    if (Date.now() < (vget('cbNext', 0) || 0)) return;
    vset('cbNext', Date.now() + rand(300, 420) * 60000);
    const bl = vget('bldList', null) || [], free = bl.filter(b => !b.gid && b.slot <= 38).map(b => b.slot);
    if (!free.length) { vset('canBuild', { ts: Date.now(), list: [] }); return; }
    try {
      const list = [];
      for (const c of [1, 2, 3]) {
        const d = navDoc(`/build.php?id=${free[0]}&category=${c}`, 60);     // „Statyti naują pastatą“ skirtukai – ATIDAROMI
        if (!d) { vset('cbNext', Date.now() + rand(10, 20) * 60000); return; }
        for (const e of d.querySelectorAll('[id^=contract_building]')) { const g = parseInt(e.id.replace('contract_building', ''), 10); const h = (e.closest('.buildingWrapper') || e.parentElement).querySelector('h2'); if (g && !list.some(x => x.gid === g)) list.push({ gid: g, cat: c, name: clean((h || {}).textContent || '').replace(/^\d+\.\s*/, '').trim() }); }
      }
      vset('canBuild', { ts: Date.now(), list });
    } catch (e) {}
  }
  const myOrders = (did = DID) => ((jget('orders', {}) || {})[String(did)] || []);
  function setOrders(did, list) { const o = jget('orders', {}) || {}; if (list.length) o[String(did)] = list; else delete o[String(did)]; jset('orders', o); }
  // Grąžina { field, building } veiksmus pagal užsakymus (arba { demolish:true }, jei pradėtas griovimas); įvykdytus išima
  // Kiekvienoje linijoje (laukai / pastatai) renkamas PIRMAS užsakymas, kuriam DABAR užtenka resursų (eilės tvarka tik tarp tų, kuriems užtenka);
  // jei nė vienam neužtenka – pirmas pagal eilę (laukia kaip anksčiau); kainos nežinomam pastatui (nėra BCOST) – po žinomų „užtenka“, bet prieš „neužtenka“
  // Romėnų standartiniai reikalavimai naujam pastatui: gid -> [[reikalaujamas gid, lygis], ...] (gid 1-4 = laukai)
  const PREREQ = { 5: [[2, 10], [15, 5]], 6: [[1, 10], [15, 5]], 7: [[3, 10], [15, 5]], 8: [[4, 5]], 9: [[4, 10], [15, 5], [8, 5]], 13: [[15, 3], [22, 1]], 14: [[16, 15]], 17: [[15, 3], [10, 1], [11, 1]], 18: [[15, 1]], 19: [[15, 3], [16, 1]], 20: [[13, 3], [22, 5]], 21: [[22, 10], [15, 5]], 22: [[15, 3], [19, 3]], 24: [[15, 10], [22, 10]], 25: [[15, 5]], 26: [[15, 5], [18, 1]], 27: [[15, 10]], 28: [[17, 20], [20, 10]], 29: [[19, 20]], 30: [[20, 20]], 10: [[15, 1]], 11: [[15, 1]], 37: [[15, 3], [16, 1]], 46: [[15, 10], [22, 15]] };
  // Trūkstami reikalavimai užsakymui: { pre:[virtualūs užsakymai], wait:txt|null }
  function prereqExpand(o, fields, builds, used, depth) {
    const res = { pre: [], wait: null }; if (depth > 4) return res;
    for (const [pg, lv] of (o.needs || PREREQ[o.gid] || [])) {
      if (pg <= 4) {
        const fs = fields.filter(f => f.gid === pg); const best = Math.max(0, ...fs.map(f => f.lvl));
        if (best >= lv) continue;
        if (fs.some(f => f.uc)) { res.wait = `laukiu: ${BNAME[pg] || pg} laukas kyla`; continue; }
        const lo = fs.slice().sort((a, b) => a.lvl - b.lvl)[0]; if (!lo) continue;
        res.pre.push({ id: 'pre' + pg, virt: true, type: 'up', slot: +lo.slot, gid: pg, to: lv }); continue;
      }
      const bi = bInfo(builds, pg), done = Math.max(0, ...builds.filter(x => x.gid === pg).map(x => x.lvl));   // reikia BAIGTO lygio
      if (done >= lv) continue;
      if (bi.slot != null) {
        if (bi.uc) { res.wait = `laukiu: ${BNAME[pg]} kyla`; continue; }
        res.pre.push({ id: 'pre' + pg, virt: true, type: 'up', slot: bi.slot, gid: pg, to: lv }); continue;
      }
      const slot = pg === 16 ? 39 : (pg >= 31 && pg <= 33) ? 40 : builds.filter(b => !b.gid && b.slot <= 38 && !used.has(+b.slot)).map(b => +b.slot)[0];
      if (!slot) { res.wait = `nėra laisvos vietos: ${BNAME[pg] || pg}`; continue; }
      used.add(slot);
      const sub = prereqExpand({ gid: pg }, fields, builds, used, depth + 1);
      sub.pre.forEach(x => { if (!res.pre.some(y => y.id === x.id)) res.pre.push(x); });
      if (sub.wait) res.wait = sub.wait;
      res.pre.push({ id: 'pre' + pg, virt: true, type: 'new', slot, gid: pg, to: lv, cat: BCAT[pg] || 1, blocked: !!sub.wait || sub.pre.length > 0 });
    }
    return res;
  }
  function orderAction(fields, builds, free, have) {
    const list0 = myOrders(), ro = resOrdPending(); if (!list0.length && !ro.length) return {};
    const used = new Set(list0.filter(o => o.type === 'new').map(o => +o.slot)); const list = [];
    for (const k of ro) {   // tyrimų užsakymai -> trūkstami pastatai
      const ex = prereqExpand({ gid: 0, needs: Object.entries(RES_CAT[k].need).map(([g, l]) => [+g, l]) }, fields, builds, used, 0);
      for (const v of ex.pre) {
        if (v.blocked || list.some(x => x.id === v.id)) continue;
        list.push(v); const sig = 'r' + k + '>' + v.id + v.to; if (vget('preSig', '') !== sig) { vset('preSig', sig); log(`Tyrimas „${RES_CAT[k].name}“: trūksta reikalavimo – pirma ${v.type === 'new' ? 'statau' : 'keliu'} ${BNAME[v.gid] || v.gid} iki ${v.to} lyg.`); }
      }
      if (ex.wait) setStatus(`tyrimas ${RES_CAT[k].name}: ${ex.wait}`);
    }
    for (const o of list0) {
      const cur0 = o.slot <= 18 ? fields.find(f => +f.slot === +o.slot) : builds.find(b => +b.slot === +o.slot);
      if (o.type !== 'demo' && !(cur0 && cur0.gid)) {
        const ex = prereqExpand(o, fields, builds, used, 0);
        for (const v of ex.pre) {
          if (v.blocked || list.some(x => x.id === v.id)) continue;
          list.push(v); const sig = o.id + '>' + v.id + v.to; if (vget('preSig', '') !== sig) { vset('preSig', sig); log(`Užsakymas „${BNAME[o.gid] || o.gid}“: trūksta reikalavimo – pirma ${v.type === 'new' ? 'statau' : 'keliu'} ${BNAME[v.gid] || v.gid} iki ${v.to} lyg.`); }
        }
        if (ex.wait || ex.pre.length) { if (ex.wait) setStatus(`užsakymas ${BNAME[o.gid] || o.gid}: ${ex.wait}`); list.push({ ...o, skipMe: true }); continue; }
      }
      list.push(o);
    }
    const out = {}, keep = [], cand = { field: [], building: [] };
    let tres = [0, 0, 0, 0]; try { tres = trainReserve(); } catch (e) {}
    const afford = (gid, lvlNext) => { if (!have) return null; const c = bCost(gid, lvlNext); if (!c) return null; const r = gid === 4 ? [0, 0, 0, 0] : tres; return c.every((v, i) => have[i] - (r[i] || 0) >= v); };
    const at = slot => slot <= 18 ? (fields.find(f => +f.slot === +slot) || null) : (builds.find(b => +b.slot === +slot) || null);
    for (const o of list) {
      if (o.skipMe) { keep.push(list0.find(x => x.id === o.id)); continue; }
      const cur = at(o.slot), eff = cur ? cur.lvl + (cur.uc ? 1 : 0) : 0, gidNow = cur ? (cur.gid || 0) : 0;
      if (o.type === 'demo') {
        if (!cur || !gidNow || cur.lvl === 0) { log('Užsakymas įvykdytas: nugriauta vieta', o.slot); continue; }
        keep.push(o);
        if (out.demolish || Date.now() < (vget('demoNext', 0) || 0)) continue;
        if (((vget('blv', {}) || {})[15] || 0) < 10) { setStatus('griovimui reikia Gyvenamojo pastato 10 lygio'); continue; }
        vset('demoNext', Date.now() + rand(4, 7) * 60000); vset('demoTarget', { slot: o.slot });
        startChore('demolish', '/build.php?gid=15'); out.demolish = true;
        continue;
      }
      if (gidNow && gidNow !== o.gid) { keep.push(o); if (o.type === 'new') setStatus(`užsakymas: vieta ${o.slot} užimta (${BNAME[gidNow] || gidNow}) – pirma nugriauk`); continue; }
      if (eff >= o.to) { log('Užsakymas įvykdytas:', BNAME[o.gid] || o.gid, 'vieta', o.slot, 'lygis', eff); continue; }
      keep.push(o);
      const lane = o.slot <= 18 ? 'field' : 'building';
      if ((cur && cur.uc) || !free[lane] || isSkipped('ord' + o.id)) continue;
      cand[lane].push({ ok: afford(o.gid, gidNow ? eff + 1 : 1), act: gidNow
        ? { lane, kind: 'upgrade', slot: o.slot, gid: o.gid, key: 'ord' + o.id, desc: `UŽSAKYMAS: ${BNAME[o.gid] || o.gid} → ${eff + 1} (iki ${o.to})` }
        : { lane, kind: 'new', slot: o.slot, gid: o.gid, cat: o.cat || BCAT[o.gid] || 1, key: 'ord' + o.id, desc: `UŽSAKYMAS: naujas ${BNAME[o.gid] || o.gid} (vieta ${o.slot})` } });
    }
    for (const lane of ['field', 'building']) {
      const c = cand[lane]; if (!c.length) continue;
      const pick = c.find(x => x.ok === true) || c.find(x => x.ok === null);
      // v23.07: užsakymas, kuriam NEUŽTENKA resursų, nebespaudžiamas (gyvai: A kaime „Grūdų laukas → 10“ 85 kartus per 20 min. „mygtuko nėra“, skriptas 4 val. neišėjo iš kaimo)
      if (!pick) { const sig = 'wait<' + c[0].act.key; if (vget('ordSkipSig', '') !== sig) { vset('ordSkipSig', sig); log(`Užsakymai: „${c[0].act.desc}“ – laukia resursų`); } out[lane + 'Wait'] = c[0].act.desc; continue; }
      if (pick !== c[0]) { const sig = pick.act.key + '<' + c[0].act.key; if (vget('ordSkipSig', '') !== sig) { vset('ordSkipSig', sig); log(`Užsakymai: „${c[0].act.desc}“ dar neužtenka resursų – keliu kitą: ${pick.act.desc}`); } }
      out[lane] = pick.act;
    }
    const keepR = keep.filter(o => o && !o.virt);
    if (keepR.length !== list0.length) setOrders(DID, keepR);
    return out;
  }
  function showOrders() {
    const old = document.getElementById('abOrd'); if (old) { old.remove(); return; }
    const vs = ownVillageList(); let cur = String(DID);
    const box = document.createElement('div'); box.id = 'abOrd';
    box.style.cssText = 'position:fixed;top:60px;left:50%;transform:translateX(-50%);z-index:100000;background:#fffaf0;color:#222;border:2px solid #a63;border-radius:8px;padding:10px;max-height:80vh;overflow:auto;font:12px sans-serif;box-shadow:0 4px 20px rgba(0,0,0,.4);min-width:480px';
    const render = () => {
      const bl = GM_getValue('bldList@' + cur, null) || [], fl = GM_getValue('fldList@' + cur, null) || [];
      const all = [...fl.map(f => ({ ...f, slot: +f.slot })), ...bl].filter(x => x.gid);
      const freeSlots = bl.filter(b => !b.gid && b.slot <= 38).map(b => b.slot);
      const lst = myOrders(cur);
      const nm = x => `${BNAME[x.gid] || 'gid ' + x.gid} ${x.lvl} lyg. (vieta ${x.slot})`;
      box.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px"><b>Statybų užsakymai</b><button id="abOrX" style="border:0;background:#a63;color:#fff;border-radius:4px;padding:2px 8px;cursor:pointer">✕</button></div>
        <div style="margin-bottom:6px">Kaimas: <select data-rmlive="1" id="abOrV">${vs.map(v => `<option value="${v.did}"${v.did === cur ? ' selected' : ''}>${v.name}</option>`).join('')}</select></div>
        ${!bl.length ? '<div style="color:#a22">Šio kaimo pastatų sąrašas dar nežinomas – skriptas jį sužinos, kai apsilankys šiame kaime (~10 min.).</div>' : ''}
        <div style="font-weight:bold;margin:6px 0 3px">Laukia vykdymo (pirmiau už planą, eilės tvarka):</div>
        ${lst.length ? lst.map((o, i) => `<div style="border-top:1px solid #eee;padding:2px 0">${i + 1}. ${o.type === 'demo' ? 'Nugriauti' : o.type === 'new' ? 'Pastatyti' : 'Kelti'} ${BNAME[o.gid] || o.gid} (vieta ${o.slot})${o.type !== 'demo' ? ' iki ' + o.to + ' lyg.' : ''} <button data-del="${o.id}" style="border:0;background:#a22;color:#fff;border-radius:3px;cursor:pointer">✕</button></div>`).join('') : '<div style="color:#555">nėra</div>'}
        <div style="font-weight:bold;margin:10px 0 3px">Kelti esamą:</div>
        <select id="abOrUp">${all.map(x => `<option value="${x.slot}|${x.gid}">${nm(x)}</option>`).join('')}</select> iki <input id="abOrUpL" type="number" min="1" max="20" value="10" style="width:45px"> lyg. <button id="abOrUpB">Pridėti</button>
        <div style="font-weight:bold;margin:10px 0 3px">Pastatyti naują:</div>
        <select id="abOrNw">${(() => {
          // tik tai, ką šiame kaime dar galima pastatyti (žaidimo sąrašas); kol nežinoma – visi, išskyrus jau esančius vienetinius
          const cb = GM_getValue('canBuild@' + cur, null), have = new Set(bl.filter(b => b.gid).map(b => +b.gid));
          const opts = cb && cb.list ? cb.list.map(x => [x.gid, x.cat, BNAME[x.gid] || x.name || 'gid ' + x.gid])
            : Object.entries(BCAT).map(([g, c]) => [+g, c, BNAME[g]]).filter(([g]) => MULTI_GIDS.includes(g) || !have.has(g));
          return opts.map(([g, c, n]) => `<option value="${g}" data-cat="${c}">${n}</option>`).join('') || '<option value="">nėra ką statyti</option>';
        })()}</select> vietoje <select id="abOrNs">${freeSlots.map(sl => `<option value="${sl}">${sl}</option>`).join('') || '<option value="">laisvų nėra</option>'}</select> iki <input id="abOrNwL" type="number" min="1" max="20" value="1" style="width:45px"> lyg. <button id="abOrNwB">Pridėti</button>
        <div style="font-weight:bold;margin:10px 0 3px">Išrasti (tyrimas Akademijoje):</div>
        ${resOrd(cur).length ? resOrd(cur).map(k => `<div style="padding:2px 0">• ${(RES_CAT[k] || {}).name || k} <button data-rdel="${k}" style="border:0;background:#a22;color:#fff;border-radius:3px;cursor:pointer">✕</button></div>`).join('') : ''}
        <select id="abOrRs">${Object.entries(RES_CAT).map(([k, r]) => `<option value="${k}">${r.name} (Akademija ${r.need[22]}${Object.entries(r.need).filter(([g]) => +g !== 22).map(([g, l]) => ', ' + (BNAME[g] || g) + ' ' + l).join('')})</option>`).join('')}</select> <button id="abOrRsB">Pridėti</button>
        <div style="color:#555;margin-top:2px">Trūkstami pastatai (ir jų reikalavimai) keliami automatiškai prieš tyrimą; tyrimas pradedamas pats, kai užtenka resursų.</div>
        <div style="font-weight:bold;margin:10px 0 3px">Nugriauti:</div>
        <select id="abOrDm">${bl.filter(b => b.gid && ![16, 15].includes(b.gid)).map(x => `<option value="${x.slot}|${x.gid}">${nm(x)}</option>`).join('')}</select> <button id="abOrDmB">Pridėti</button>
        <div id="abRoles" style="font-weight:bold;margin:12px 0 3px;border-top:1px solid #dcb;padding-top:8px">Kaimų rolės</div>
        <table style="border-collapse:collapse">${vs.map(v => `<tr><td style="padding:2px 8px 2px 0"><b>${v.name}</b></td><td><select data-role="${v.did}">${[['RESOURCE', 'DEF (resursinis – numatyta)'], ['RESOURCE_START', 'OFF (pagrindinis kariuomenės)'], ['OFF_SCOUT', 'OFF + žvalgai'], ['HAMMER', 'HAMMER']].map(([k, t]) => `<option value="${k}"${roleRaw(v.did) === k ? ' selected' : ''}>${t}</option>`).join('')}</select></td></tr>`).join('')}</table>
        <label style="display:block;margin-top:6px"><input type="checkbox" id="abHmO10"${hmOver10() ? ' checked' : ''}> Leisti HAMMER kaime kelti resursų laukus virš 10 lygio (išjungta – skriptas ten stoja ties 10, aukščiau kelsi pats)</label>
        <div style="color:#555;margin-top:2px">Nieko nepasirinkus kaimas – DEF. OFF ir HAMMER – po kelis kaimus (kiekvienas stato Ligoninę). „OFF + žvalgai“ – kaip OFF, bet Arklidėje dar gamina žvalgus (iki 500) ir Kalvėje juos tobulina iki 20. HAMMER: pirmas pildomas didžiausias (pagrindinis), kai jo eilės 20 val. pilnos – kitas; resursai keliauja į artimiausią. Rolė taikoma pagal kaimo pavadinimą, todėl dingus kaimui kiti nebeslenka. Pakeitimas įsigalioja per kelias sekundes (skriptas kitą kartą atidarydamas kaimą).</div>
        <div style="color:#555;margin-top:8px">Griovimui reikia Gyvenamojo pastato 10 lygio; griaunama po lygį, kol nugriaunama visai. Pastatyti kitą toje vietoje: pirma „Nugriauti“, tada „Pastatyti naują“ (vieta atsiras sąraše, kai bus tuščia). Planas gali tą patį pastatą vėliau atstatyti, jei jis yra plane.</div>`;
      box.querySelector('#abOrX').onclick = () => box.remove();
      box.querySelector('#abHmO10').onchange = e => { GM_setValue('hmOver10', e.target.checked ? '1' : ''); log('HAMMER laukai virš 10:', e.target.checked ? 'leista' : 'neleista'); };
      box.querySelectorAll('select[data-role]').forEach(sel => sel.onchange = () => { roleMapSet(sel.dataset.role, sel.value); log('Kaimo rolė:', sel.dataset.role, sel.value); try { paintHmRef(); } catch (e) {} render(); });
      box.querySelector('#abOrV').onchange = e => { cur = e.target.value; render(); };
      const add = o => { if (o.to) o.to = Math.min(o.to, o.gid === 23 ? 10 : 20); const l = myOrders(cur); l.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), ...o }); setOrders(cur, l); log('Užsakymas pridėtas:', cur, JSON.stringify(o)); render(); };
      box.querySelectorAll('[data-del]').forEach(b => b.onclick = () => { setOrders(cur, myOrders(cur).filter(o => o.id !== b.dataset.del)); render(); });
      const up = box.querySelector('#abOrUpB'); if (up) up.onclick = () => { const [sl, g] = box.querySelector('#abOrUp').value.split('|').map(Number); if (sl) add({ type: 'up', slot: sl, gid: g, to: Math.max(1, +box.querySelector('#abOrUpL').value || 1) }); };
      const nw = box.querySelector('#abOrNwB'); if (nw) nw.onclick = () => { const sl = +box.querySelector('#abOrNs').value; const so = box.querySelector('#abOrNw').selectedOptions[0]; if (sl && so && so.value) add({ type: 'new', slot: sl, gid: +so.value, cat: +so.dataset.cat || BCAT[+so.value] || 1, to: Math.max(1, +box.querySelector('#abOrNwL').value || 1) }); };
      box.querySelectorAll('[data-rdel]').forEach(b => b.onclick = () => { setResOrd(cur, resOrd(cur).filter(k => k !== b.dataset.rdel)); render(); });
      const rsb = box.querySelector('#abOrRsB'); if (rsb) rsb.onclick = () => { const k = box.querySelector('#abOrRs').value; const l = resOrd(cur); if (k && !l.includes(k)) { l.push(k); setResOrd(cur, l); log('Tyrimo užsakymas pridėtas:', cur, k); } render(); };
      const dm = box.querySelector('#abOrDmB'); if (dm) dm.onclick = () => { const [sl, g] = (box.querySelector('#abOrDm').value || '').split('|').map(Number); if (sl) add({ type: 'demo', slot: sl, gid: g }); };
    };
    render(); document.body.appendChild(box);
  }
  function showMarket() {
    const old = document.getElementById('abMkt'); if (old) { old.remove(); return; }
    const vs = ownVillageList(), c = jget('mktCfg', {}), cv = c.v || {};
    const opt = (sel, list) => list.map(([v, t]) => `<option value="${v}"${String(sel) === String(v) ? ' selected' : ''}>${t}</option>`).join('');
    const box = document.createElement('div'); box.id = 'abMkt';
    box.style.cssText = 'position:fixed;top:60px;left:50%;transform:translateX(-50%);z-index:100000;background:#fffaf0;color:#222;border:2px solid #357;border-radius:8px;padding:10px;max-height:80vh;overflow:auto;font:12px sans-serif;box-shadow:0 4px 20px rgba(0,0,0,.4);min-width:520px';
    const log8 = jget('sentLog', []).slice(-8).reverse().map(e => `${hhmm(e.ts)} ${((vs.find(v => v.did === e.from) || {}).name) || e.from} → ${((vs.find(v => v.did === e.to) || {}).name) || e.to}: ${e.amt.join(' / ')}`).join('<br>') || '–';
    box.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px"><b>Turgus – resursų siuntimas tarp kaimų</b><button id="abMktX" style="border:0;background:#357;color:#fff;border-radius:4px;padding:2px 8px;cursor:pointer">✕</button></div>
      <div style="margin-bottom:6px"><b>Prioritetinis kaimas</b> (į jį siunčia visi kaimai su režimu „Auto“):
        <select id="abMkP">${opt(c.prio || '', [['', '– nėra (automatika kaip anksčiau)'], ...vs.map(v => [v.did, v.name])])}</select>
        pildyti iki <input id="abMkF" type="number" min="10" max="100" value="${c.fill || 90}" style="width:50px"> % sandėlio</div>
      <table style="border-collapse:collapse;width:100%"><tr style="background:#dde6f0"><th style="text-align:left;padding:3px">Kaimas</th><th>Režimas</th><th>Į kurį (rankinis)</th><th>Palikti sau %<br><span style="font-weight:normal">gamybos/val.</span></th><th>Grūdų palikti %<br><span style="font-weight:normal">gamybos/val.</span></th><th>Siųsti grūdus</th></tr>
      ${vs.map(v => { const m = cv[v.did] || {}; return `<tr data-did="${v.did}" style="border-top:1px solid #dde"><td style="padding:3px;font-weight:bold">${v.name}</td>
        <td><select class="mkM">${opt(m.mode || 'auto', [['auto', 'Auto'], ['manual', 'Rankinis'], ['off', 'Nesiųsti']])}</select></td>
        <td><select class="mkT">${opt(m.to || '', [['', '–'], ...vs.filter(o => o.did !== v.did).map(o => [o.did, o.name])])}</select></td>
        <td><input class="mkK" type="number" min="0" max="100" value="${m.keep ?? 0}" style="width:50px"></td>
        <td><input class="mkC" type="number" min="0" max="100" value="${m.keepCrop ?? 10}" style="width:50px"></td>
        <td style="text-align:center"><input class="mkG" type="checkbox"${m.crop === false ? '' : ' checked'}></td></tr>`; }).join('')}
      </table>
      <div style="color:#555;margin:6px 0">Auto: jei yra prioritetinis kaimas – siunčia į jį; jei nėra – kaip anksčiau (grandinė ir laukų spurtas). Rankinis: visada į pasirinktą kaimą. Nesiųsti: šis kaimas niekam nesiunčia.
        „Palikti sau %“ – nuo kaimo VALANDINĖS GAMYBOS (ne nuo sandėlio): pvz. 40 % – kaimas pasilieka 40 % to, ką prigamina, 60 % siunčiama (kaupiama iki ${MKT_BUD_CAP_H} val.; rezervo kariams neliečia). Be to, jei sandėlis > ${Math.round(MKT_OVER_PCT * 100)} % ir kaime dabar nėra ką statyti – siunčiamas ir perteklius virš ${Math.round(MKT_OVER_PCT * 100)} %.
        Gavėjui pildoma iki nurodyto %, įskaičiuojant pakeliui esančius siuntinius. Į kaimą, į kurį artėja puolimas (≤ 60 min.), nesiunčiama.</div>
      <button id="abMkS" style="padding:3px 10px;background:#357;color:#fff;border:0;border-radius:4px;cursor:pointer">Išsaugoti</button>
      <div style="margin:10px 0 0;border-top:1px solid #dde;padding-top:8px"><label><input type="checkbox" id="abMkB"${bldFeedOn() ? ' checked' : ''}> <b>Statybų rėmimas</b> – kai kaimui trūksta resursų kitam plano pastatui ar laukui, trūkstamą dalį atsiunčia kaimas, turintis tos žaliavos daugiausia</label>
        <div style="color:#555">Siuntėjas pasilieka ≥ ${Math.round(BLD_FEED_KEEP * 100)} % sandėlio (pilnai pastatytas DEF kaimas – laukai ir pastatai – 0 %, Hammer – ${Math.round(BLD_FEED_KEEP_HAMMER * 100)} %), savo kito pastato kainą ir rezervą kariams. Siunčiama tik tiek, kiek trūksta ir telpa gavėjui (atskaičius pakeliui esančius). Kaimai su režimu „Nesiųsti“ nesiunčia. Jungiklis veikia iškart.</div>
        <div style="font-size:11px;margin-top:3px">Dabar trūksta: ${Object.entries(jget('bNeed', {}) || {}).filter(([d, n]) => n && Date.now() - n.ts < BLD_FEED_FRESH_MIN * 60000).map(([d, n]) => `<div>${((vs.find(v => v.did === d) || {}).name) || d}: ${n.desc} – trūksta ${n.need.join(' / ')} (${hhmm(n.ts)})</div>`).join('') || '–'}</div></div>
      <div style="font-weight:bold;margin:12px 0 3px;border-top:1px solid #dde;padding-top:8px">Siųsti nurodytą kiekį</div>
      <div>Iš <select id="abSoF">${opt(String(DID), vs.map(v => [v.did, v.name]))}</select> į <select id="abSoT">${opt((vs.find(v => v.did !== String(DID)) || {}).did || '', vs.map(v => [v.did, v.name]))}</select>
        <select id="abSoE">${opt('0', [['0', 'vieną kartą'], ['1', 'kas 1 val.'], ['2', 'kas 2 val.'], ['4', 'kas 4 val.'], ['6', 'kas 6 val.'], ['12', 'kas 12 val.'], ['24', 'kas 24 val.']])}</select></div>
      <div style="margin:4px 0">Mediena <input id="abSo0" type="number" min="0" value="0" style="width:65px"> Molis <input id="abSo1" type="number" min="0" value="0" style="width:65px"> Geležis <input id="abSo2" type="number" min="0" value="0" style="width:65px"> Grūdai <input id="abSo3" type="number" min="0" value="0" style="width:65px">
        <button id="abSoA" style="padding:2px 8px;background:#357;color:#fff;border:0;border-radius:4px;cursor:pointer">Pridėti</button></div>
      <div id="abSoL" style="font-size:11px"></div>
      <div style="color:#555;margin-top:4px">Siunčiama pirmiau už automatiką (ir kai kaimui nustatyta „Nesiųsti“). Jei dabar tiek resursų nėra ar netelpa į prekeivius – siunčiama kiek galima, likutis – vėliau.</div>
      <div style="color:#555;margin-top:8px">Paskutiniai siuntimai:</div><div style="font-size:11px">${log8}</div>`;
    document.body.appendChild(box);
    document.getElementById('abMktX').onclick = () => box.remove();
    document.getElementById('abMkB').onchange = e => { GM_setValue('bldFeedOn', e.target.checked ? '1' : ''); actLog('Statybų rėmimas: ' + (e.target.checked ? 'ĮJUNGTAS' : 'išjungtas')); };
    const vn = d => ((vs.find(v => v.did === String(d)) || {}).name) || d;
    const soRender = () => {
      const l = shipOrders();
      box.querySelector('#abSoL').innerHTML = l.length ? l.map(o => `<div style="border-top:1px solid #eee;padding:2px 0">${vn(o.from)} → ${vn(o.to)}: ${o.amt.join(' / ')} ${o.every ? 'kas ' + o.every + ' val.' : 'vieną kartą'} · liko ${o.left.join(' / ')}${o.next > Date.now() ? ' · kitas ' + hhmm(o.next) : ''} <button data-so="${o.id}" style="border:0;background:#a22;color:#fff;border-radius:3px;cursor:pointer">✕</button></div>`).join('') : '<span style="color:#555">užsakymų nėra</span>';
      box.querySelectorAll('[data-so]').forEach(b => b.onclick = () => { jset('shipOrders', shipOrders().filter(o => o.id !== b.dataset.so)); soRender(); });
    };
    soRender();
    document.getElementById('abSoA').onclick = () => {
      const from = box.querySelector('#abSoF').value, to = box.querySelector('#abSoT').value;
      const amt = [0, 1, 2, 3].map(k => Math.max(0, parseInt(box.querySelector('#abSo' + k).value, 10) || 0));
      if (!from || !to || from === to || !amt.some(v => v > 0)) { box.querySelector('#abSoL').insertAdjacentHTML('afterbegin', '<div style="color:#a22">pasirink skirtingus kaimus ir kiekį</div>'); return; }
      const l = shipOrders(); l.push({ id: Date.now().toString(36), from, to, amt, left: [...amt], every: +box.querySelector('#abSoE').value || 0, next: 0 }); jset('shipOrders', l);
      GM_setValue('shipNext@' + from, 0); log('Siuntimo užsakymas pridėtas:', vn(from), '→', vn(to), amt.join('/'));
      soRender();
    };
    document.getElementById('abMkS').onclick = () => {
      const nc = { prio: document.getElementById('abMkP').value, fill: +document.getElementById('abMkF').value || 90, v: {} };
      for (const tr of box.querySelectorAll('tr[data-did]')) {
        nc.v[tr.dataset.did] = { mode: tr.querySelector('.mkM').value, to: tr.querySelector('.mkT').value, keep: +tr.querySelector('.mkK').value || 0, keepCrop: +tr.querySelector('.mkC').value || 0, crop: tr.querySelector('.mkG').checked };
      }
      jset('mktCfg', nc);
      for (const v of vs) GM_setValue('supplyNext@' + v.did, 0);           // nauji nustatymai – veikia iškart
      log('Turgaus nustatymai išsaugoti:', JSON.stringify(nc));
      box.remove();
    };
  }
  // ---- PERPILDYMO APSAUGA: kaimas pilnas ≥ OVF_SEND – perteklius virš OVF_KEEP keliauja į HAMMER kaimą; HAMMER kaime (ar kai nusiųsti nepavyksta) –
  //      iš pertekliaus iš karto treniruojami kariai (nesvarbu, kokia ilga eilė ar pasiekti tikslai). Svarbiausia – kad resursai neišbėgtų per kraštus ----
  // Siuntėjas: bent viena žaliava ≥ OVF_SEND → VISŲ žaliavų perteklius virš OVF_KEEP keliauja į HAMMER, bet TIK tiek, kiek HAMMER priims (iki HAMMER_RECV_FILL sandėlio,
  // įskaitant pakeliui esančius siuntinius ir tilpimą į sandėlį / prekeivius). HAMMER gautą kiekį iškart paverčia kariais: gamina nuo OVF_TRAIN_H iki OVF_KEEP.
  // (HAMMER_RECV_FILL > OVF_TRAIN_H – kad priimtas kiekis visada pasiektų gamybos ribą ir neužsistovėtų; likę 20 % – atsarga nuo persipildymo)
  const OVF_SEND = 0.90, OVF_KEEP = 0.40, OVF_TRAIN_H = 0.70, OVF_TRAIN = 0.92, HAMMER_RECV_FILL = 0.80;
  // ---- v22.87: PERPILDYMO PROGNOZĖ. Skriptas žino gamybą (dorf1 lentelė / Plus apžvalga), todėl skaičiuoja, kiek bus sandėlyje / klėtyje, kai kaimą
  // pamatys KITĄ kartą: įprastai – po ~1,5 × lankymo intervalo; prieš pertrauką – po ilgiausios pertraukos (+ ratas); prieš naktį – po visos nakties pauzės.
  // Jei tada būtų ≥ OVF_SEND / OVF_TRAIN – perteklius išsiunčiamas / paverčiamas kariais DABAR (o ne kai jau prisipildė, nes per pertrauką niekas nežiūri).
  function awayH(did = DID) {
    const now = Date.now();
    try { if (NIGHT_PAUSE && (preNightNow() || (hoursToPauseStart() > 0 && hoursToPauseStart() <= 1))) { const w = pauseWindow(); return Math.max(1, (w.to || 0) - (w.from || 0)) + 0.5; } } catch (e) {}
    const pb = now - (GM_getValue('preBreakTs', 0) || 0) < PREBREAK_MIN * 60000, sEnd = GM_getValue('sessEnd', 0) || 0;
    if (pb || (sEnd && sEnd - now < 10 * 60000 && now >= (GM_getValue('breakEnd', 0) || 0))) return LONG_BREAK[1] / 60 + visitMax(did) / 60;
    return 1.5 * visitMax(did) / 60;
  }
  function prodHere() {                                                   // šio kaimo gamyba /val. (grūdai – su karių valgymu)
    const p = [...document.querySelectorAll('#production .num')].map(e => parseInt(clean(e.textContent).replace(/[^\d-]/g, ''), 10));
    if (p.length >= 4 && p.slice(0, 4).every(x => !isNaN(x))) { const c = cropNet(); return [p[0], p[1], p[2], c !== null && !isNaN(c) ? c : p[3]]; }
    const t = (jget('villStock', {}) || {})[String(DID)]; return t && t.prod && t.prod.length >= 4 ? t.prod : null;
  }
  const projFill = (have, cw, cg, prod, h) => have.map((x, k) => (x + Math.max(0, (prod || [])[k] || 0) * h) / (k < 3 ? cw : cg));
  function ovfSoonOf(did, h) {                                            // kitam kaimui (villStock – Plus apžvalga / paskutinis apsilankymas)
    const t = (jget('villStock', {}) || {})[String(did)]; if (!t || !t.have || !t.cw || !t.cg || !t.prod) return 0;
    const hh = h + (Date.now() - t.ts) / 3600000;
    return Math.max(...projFill(t.have, t.cw, t.cg, t.prod, hh));
  }
  function ovfChore() {
    if (Date.now() < (vget('ovfNext', 0) || 0)) return false;
    const st = stockInfo(); if (!st.cw || !st.cg) return false;
    const now0 = st.have.map((h, k) => h / (k < 3 ? st.cw : st.cg)), H = awayH(), pf = projFill(st.have, st.cw, st.cg, prodHere(), H);
    const fill = now0.map((f, k) => Math.max(f, pf[k])), top = Math.max(...fill);
    if (top >= Math.min(OVF_SEND, OVF_TRAIN_H) && Math.max(...now0) < Math.min(OVF_SEND, OVF_TRAIN_H) && Date.now() - (vget('ovfPredLog', 0) || 0) > 20 * 60000) {
      vset('ovfPredLog', Date.now()); log(`PERPILDYMO PROGNOZĖ: dabar ${Math.round(Math.max(...now0) * 100)} %, po ~${H.toFixed(1)} val. (kol vėl pamatysiu) būtų ${Math.round(top * 100)} % – mažinu dabar`);
    }
    if (top < Math.min(OVF_SEND, OVF_TRAIN_H)) return false;
    if (ROLE === 'HAMMER' && top < 0.85 && settlerSaving()) return false;   // HAMMER taupo kolonistams – iki 85 % kariams neleidžiam
    vset('ovfNext', Date.now() + rand(4, 8) * 60000);
    const vs = ownVillageList(), hd = (supplyHammer() || {}).did;    // v22.74: pirmas HAMMER, kurio eilės ne pilnos
    if (ROLE !== 'HAMMER' && hd && top >= OVF_SEND && !mktNoSend() && !attackSoon(String(hd), 60) && !hammerQFull()) {   // v22.56: HAMMER eilės pilnos – perteklius į karius čia
      const tv = vs.find(v => v.did === hd);
      const room = destRoom(hd, HAMMER_RECV_FILL, 45) || [0, 0, 0, 0];      // tik tiek, kiek HAMMER priims (≤ HAMMER_RECV_FILL sandėlio); jo duomenys seni – nesiunčiam (laukiam, kol skriptas jį aplankys)
      if (!destRoom(hd, HAMMER_RECV_FILL, 45)) setStatus(`perpildymas: „${(tv || {}).name}“ sandėlio duomenys seni – laukiu`);
      const send = [0, 1, 2, 3].map(k => Math.max(0, Math.min(room[k], Math.floor(st.have[k] - OVF_KEEP * (k < 3 ? st.cw : st.cg)))));   // kai bent viena žaliava ≥ OVF_SEND – VISOS žaliavos mažinamos iki OVF_KEEP
      if (tv && tv.x !== null && send.reduce((a, b) => a + b, 0) >= SUPPLY_MIN) {
        log(`PERPILDYMAS (${Math.round(top * 100)} %): perteklius ${send.join('/')} → HAMMER „${tv.name}“`);
        setStatus(`perpildymas ${Math.round(top * 100)} % – siunčiu į „${tv.name}“`);
        jset('supplyPlan', { did: String(hd), x: tv.x, y: tv.y, send: send.slice(0, 3), crop: send[3], route: true });
        startChore('supply', '/build.php?gid=17&t=5');
        return true;
      }
    }
    if (top >= (ROLE === 'HAMMER' ? OVF_TRAIN_H : OVF_TRAIN)) {
      if (ROLE === 'HAMMER' && hammerFullOf(String(DID))) return hqfShareChore();     // v22.56: eilės pilnos – ne į eilę, o kitiems kaimams
      // v22.72: Kareivinės pilnos (≥ 20 val.) – EI viso pertekliaus nesunaudoja (riboja molis), todėl mediena / molis / geležis virš HQF_KEEP – artimiausiems kaimams legionieriams
      if (ROLE === 'HAMMER' && !emergOn() && Math.max(0, ((vget('qEnd', {}) || {})[19] || 0) - Date.now()) / 3600000 >= hCapH() && hqfShareChore(true)) return true;
      const tc = trainCfgFor(DID);
      if (tc.mode !== 'off') { if (ovfTrain()) return true; if (ROLE === 'HAMMER') return hqfShareChore(true); return false; }   // v22.72: HAMMER pastatų eilės pilnos – perteklius kitiems kaimams
    }
    return false;
  }
  // ---- PASTATYTAS KAIMAS → HAMMER: kai plano nebeliko (laukai ir pastatai iki tavo ribų), statybų užsakymų nėra ir kaime nenustatyta gaminti karių –
  //      kaime lieka tik DRAIN_KEEP (5 %) sandėlio + resursai kitam grūdų laukui (keliami po vieną, iki CROP_SURPLUS_MAX), visa kita – į HAMMER,
  //      tik tiek, kiek HAMMER priims (destRoom). HAMMER iš to nuolat gamina karius (perpildymo apsauga) ----
  const DRAIN_KEEP = 0.05, DRAIN_EVERY = [8, 15];
  // ---- v22.56: HAMMER EILĖS PILNOS: kai HAMMER Kareivinių IR Arklidės eilės ≥ HAMMER_Q_FULL_H val., naujų karių HAMMER nebeužsako (jie vis tiek būtų
  //      paruošti tik po paros), kiti kaimai į HAMMER nebesiunčia (perteklius lieka jiems – jie gamina legionierius patys), o HAMMER savo medieną / molį /
  //      geležį (virš HQF_KEEP sandėlio) siunčia artimiausiems pastatytiems kaimams su Kareivinėmis – ten iš jų gaminami legionieriai (eilės riba ten – HQF_DEF_QH).
  //      Kai HAMMER eilė nukrenta žemiau ribos – viskas grįžta kaip buvo ----
  const hCapH = () => HAMMER_Q_FULL_H + (preNightNow() ? preNightExtraH() : 0);   // v22.78: prieš naktį HAMMER eilė gali būti ilgesnė (per naktį ji sutirpsta)
  const HQF_SHARE_ON = false, HAMMER_OVF_FILL = 0.80, HAMMER_OVF_KEEP = 0.30, HAMMER_OVF_EVERY = [10, 20], HAMMER_OVF_Q_H = 72;   // v23.28
  const HAMMER_Q_FULL_H = 20, HQF_KEEP = 0.30, HQF_EVERY = [8, 15], HQF_DEF_QH = 12, HQF_FILL = 0.85;
  // v22.74: KELI HAMMER. Pagrindinis – daugiausia gyventojų turintis HAMMER (lygiu atveju – pirmas kaimų sąraše). Resursai (perteklius, pastatytų kaimų likutis,
  // avarinis siuntimas) eina PIRMAM pagal eilę HAMMER, kurio eilės dar ne pilnos (Kareivinės ir Arklidė < HAMMER_Q_FULL_H val.): pirma pagrindiniam, kai jo pilnos –
  // kitam HAMMER; kai visų pilnos – kaimai gamina legionierius patys. Grūdai – pirmam HAMMER, kuriam jų trūksta.
  function hammerList() {
    const idx = allVillages(), pop = d => { try { return villPopOf(d); } catch (e) { return 0; } };
    return ownVillageList().filter(v => roleOf(v.did) === 'HAMMER').sort((a, b) => (pop(b.did) - pop(a.did)) || (idx.indexOf(a.did) - idx.indexOf(b.did)));
  }
  function hammerFullOf(did) {
    try {
      const lv = GM_getValue('blv@' + did, {}) || {}, q = GM_getValue('qEnd@' + did, {}) || {}, now = Date.now();
      const gs = [19, 20].filter(g => (lv[g] || 0) >= 1); if (!gs.length) return false;
      return gs.every(g => ((q[g] || 0) - now) >= HAMMER_Q_FULL_H * 3600000);
    } catch (e) { return false; }
  }
  // v22.75: KURIAM HAMMER SIŲSTI – ARTIMIAUSIAM iš tų, kurių eilės ne pilnos; pagrindiniam pirmenybė: jo atstumas skaičiuojamas × HAMMER_PRIMARY_K
  // (0,5 – pagrindinis renkamas, nebent kitas HAMMER daugiau nei 2 kartus arčiau). Pilnas HAMMER nerenkamas visai.
  const HAMMER_PRIMARY_K = 0.5;
  function hammerScore(h, fromDid) {
    const vl = ownVillageList(), f = vl.find(v => v.did === String(fromDid)) || {}, d = (f.x == null || h.x == null) ? 50 : Math.hypot(h.x - f.x, h.y - f.y);
    return d * ((hammerList()[0] || {}).did === h.did ? HAMMER_PRIMARY_K : 1);
  }
  // v22.82: OFF KAIMAS – ATSARGINIS GAVĖJAS. Kai VISŲ HAMMER Kareivinių / Arklidės eilės pilnos (≥ 20 val.), perteklius keliauja į OFF kaimą (jei jis turi
  // Kareivines / Arklidę ir jo eilės dar ne pilnos), o OFF tada gamina Imperatoriaus raitelius ir legionierius kaip HAMMER (tos pačios 20 val. eilių ribos).
  // Kol bent vienas HAMMER ne pilnas – siunčiama tik HAMMER (pirmenybė). Jungiklis – meniu „Kariai ir reidai“.
  const offRecvOn = () => false;   // v23.25: IŠJUNGTA tavo taisykle – DEF kaimų resursai keliauja TIK į HAMMER, į OFF kaimus nesiunčiami (buvo: GM 'offRecv')
  const hammersAllFull = () => { const hs = hammerList(); return hs.length > 0 && hs.every(h => hammerFullOf(h.did)); };
  function offCanRecv(fromDid, exclude) {                                // v22.83: OFF kaimų gali būti keli – artimiausias ne pilnas
    if (!offRecvOn() || !hammersAllFull()) return null;
    const vl = ownVillageList(), f = fromDid ? vl.find(v => v.did === String(fromDid)) || {} : {};
    const dist = o => (f.x == null || o.x == null) ? 50 : Math.hypot(o.x - f.x, o.y - f.y);
    return vl.filter(o => roleOf(o.did) === 'RESOURCE_START' && o.did !== exclude && o.did !== String(fromDid || '')).filter(o => {
      const lv = GM_getValue('blv@' + o.did, {}) || {};
      return ((lv[19] || 0) >= 1 || (lv[20] || 0) >= 1) && !hammerFullOf(o.did);
    }).sort((a, b) => dist(a) - dist(b))[0] || null;
  }
  const offTrainNow = () => ROLE === 'RESOURCE_START' && offRecvOn() && hammersAllFull();   // OFF gamina kaip HAMMER
  const QCAP_ROLE = ROLE === 'HAMMER' || ROLE === 'RESOURCE_START';      // eilių riba (20 val.) taikoma ir OFF
  const supplyHammer = (fromDid = String(DID), exclude) => hammerList().filter(h => h.did !== exclude && h.did !== String(fromDid) && !hammerFullOf(h.did)).sort((a, b) => hammerScore(a, fromDid) - hammerScore(b, fromDid))[0]
    || offCanRecv(fromDid, exclude);
  function hammerQFull() { return hammersAllFull() && !offCanRecv(String(DID)); }   // VISŲ HAMMER eilės pilnos (ir OFF negali priimti)
  const hammerQH = () => { const h = ROLE === 'HAMMER' ? ownVillageList().find(v => v.did === String(DID)) : hammerList()[0]; if (!h) return null; const q = GM_getValue('qEnd@' + h.did, {}) || {}, now = Date.now(); return [19, 20].map(g => Math.max(0, Math.round(((q[g] || 0) - now) / 3600000))); };
  function hqfShareChore(force) {
    if (!HQF_SHARE_ON) return false;                                       // v23.28 (tavo taisyklė): HAMMER savo resursų kitiems kaimams NEsiunčia – perteklius jo dirbtuvėms (katapultos)
    if (ROLE !== 'HAMMER' || mktNoSend() || !(force || hammerFullOf(String(DID))) || Date.now() < (vget('hqfNext', 0) || 0)) return false;
    vset('hqfNext', Date.now() + rand(...HQF_EVERY) * 60000);
    if (attackInMin() < 60) return false;                                   // HAMMER puolamas – resursų neišvežinėjam (gelbėjimas turi savo logiką)
    const st = stockInfo(); if (!st.cw) return false;
    noteStock();
    const surplus = [0, 1, 2].map(k => Math.max(0, Math.floor(st.have[k] - HQF_KEEP * st.cw)));
    if (surplus[0] + surplus[1] + surplus[2] < SUPPLY_MIN) return false;
    const me = ownVillageList().find(v => v.did === String(DID)) || {}, now = Date.now();
    { const oh0 = supplyHammer(String(DID)), oh = oh0 && oh0.x !== null && !attackSoon(oh0.did, 60) ? oh0 : null;   // v22.75: artimiausias (pagrindiniam – pirmenybė) kitas ne pilnas HAMMER   // v22.74: pirma – kitam HAMMER, kurio eilės dar ne pilnos
      const room = oh && destRoom(oh.did, HQF_FILL, 60);
      if (oh && room) { const send = [0, 1, 2].map(k => Math.min(surplus[k], room[k]));
        if (send[0] + send[1] + send[2] >= SUPPLY_MIN) {
          log(`HAMMER „${me.name || DID}“ eilės pilnos → resursai kitam HAMMER „${oh.name}“: ${send.join('/')}`);
          setStatus(`eilės pilnos – siunčiu į HAMMER „${oh.name}“ ${send.join('/')}`);
          jset('supplyPlan', { did: oh.did, x: oh.x, y: oh.y, send, crop: 0, route: true });
          startChore('supply', '/build.php?gid=17&t=5'); return true; } } }
    const cand = ownVillageList().filter(v => v.did !== String(DID) && v.x !== null && roleOf(v.did) !== 'HAMMER' && !attackSoon(v.did, 60) && !newvActive(v.did))
      .filter(v => ((GM_getValue('blv@' + v.did, {}) || {})[19] || 0) >= 1 && now - (GM_getValue('planDoneTs@' + v.did, 0) || 0) < 6 * 3600000)   // pastatytas kaimas su Kareivinėmis – jis gamina legionierius
      .filter(v => ((jget('trainCfg', {})[v.did] || {}).mode) !== 'off')
      .map(v => ({ ...v, d: me.x !== undefined && me.x !== null ? Math.hypot(v.x - me.x, v.y - me.y) : 99, room: destRoom(v.did, HQF_FILL, 60) }))
      .filter(v => v.room && v.room[0] + v.room[1] + v.room[2] >= SUPPLY_MIN)
      .sort((a, b) => a.d - b.d);
    if (!cand.length) { setStatus(`HAMMER eilės pilnos (${(hammerQH() || []).join(' / ')} val.) – nėra kaimo, kuris priimtų resursus (sandėliai pilni / duomenys seni)`); return false; }
    const t = cand[0], send = [0, 1, 2].map(k => Math.min(surplus[k], t.room[k]));
    log(`HAMMER eilės pilnos (Kareivinės / Arklidė ${(hammerQH() || []).join(' / ')} val. ≥ ${HAMMER_Q_FULL_H}) → resursai artimiausiam kaimui „${t.name}“ (${t.d.toFixed(1)} lauk.): ${send.join('/')} – ten bus gaminami legionieriai`);
    setStatus(`HAMMER eilės pilnos – siunčiu į „${t.name}“ ${send.join('/')}`);
    jset('supplyPlan', { did: t.did, x: t.x, y: t.y, send, crop: 0, route: true });
    startChore('supply', '/build.php?gid=17&t=5');
    return true;
  }
  // v23.24: PASTATYTO DEF KAIMO RESURSAI (taisyklė iš tavo žodžių):
  //  • HAMMER Kareivinių ir Arklidės eilės < 20 val. – resursai pirmiausia į HAMMER (kiek jo sandėlis priima, iki 95 %); DEF kaimas tada karių negamina;
  //  • HAMMER eilės ≥ 20 val. (hammerQFull) – DEF kaimas viską naudoja legionieriams, į HAMMER siunčia tik LIKUTĮ (ir tik tiek, kad HAMMER neperpildytų);
  //  • HAMMER sandėlis pilnas / jo duomenys seni – DEF kaimas resursų netaupo, gamina pats.
  function hammerTakes() {
    if (hammerQFull() || mktNoSend()) return false;
    const hd = (supplyHammer() || {}).did; if (!hd || hd === String(DID) || attackSoon(String(hd), 60)) return false;
    const room = destRoom(hd, 0.95, 90); return !!room && room[0] + room[1] + room[2] >= SUPPLY_MIN;
  }
  function drainWanted(ignorePlan) {
    if (ROLE === 'HAMMER' || !GM_getValue('buildOn', true)) return false;
    if (!ignorePlan) { const ts = vget('planDoneTs', 0) || 0; if (!ts || Date.now() - ts > 3 * 3600000) return false; }
    if (myOrders().length || settlerSaving()) return false;
    if (!ownVillageList().some(v => roleOf(v.did) === 'HAMMER')) return false;
    // v22.37: DEF kaimas, gaminantis legionierius, siunčia tik likutį (drainKeep palieka legionieriams tinkamą dalį)
    const tc = trainCfgFor(DID);
    if (tc.mode === 'custom') {                                           // PASIRINKTA ir dar ne visi kariai pagaminti iki „iki kiek“ – kaimas dar gamina sau
      const cnt = ((jget('troopCnts', {}) || {})[DID] || {}).c || {};
      if (Object.entries(tc.units || {}).some(([u, m]) => m > 0 && UNITS_R[u] && ((vget('blv', {}) || {})[UNITS_R[u].g] || 0) >= 1 && (cnt[u] || 0) < m)) return false;
    }
    return true;
  }
  function drainKeep(st) {                                                 // kiek palikti: 5 % + kito grūdų lauko kaina (jei dar yra ką kelti)
    const keep = [0, 1, 2, 3].map(k => Math.ceil(DRAIN_KEEP * (k < 3 ? st.cw : st.cg)));
    if (defArmyNeed() > 0 && hammerQFull()) {                              // v23.24: tik kai HAMMER eilės pilnos (kitaip resursai pirmiausia HAMMER). v22.37: paliekam tai, kas tinka legionieriams, siunčiam likutį
      const c = UCOST[DEF_ARMY_UNIT], n = Math.max(0, Math.floor(Math.min(...c.map((v, k) => (st.have[k] - keep[k]) / v))));
      c.forEach((v, k) => (keep[k] += n * v));
    }
    if (CROP_SURPLUS_ROLES.includes(ROLE)) {
      const cf = (vget('fldList', []) || []).filter(f => f.gid === 4 && f.lvl + (f.uc ? 1 : 0) < CROP_SURPLUS_MAX).sort((a, b) => a.lvl - b.lvl)[0];
      const c = cf && !(vget('fldList', []) || []).some(f => f.uc) ? bCost(4, cf.lvl + 1) : null;   // laukas jau statomas – kito dar nereikia
      if (c) c.forEach((v, k) => (keep[k] += v));
    }
    return keep;
  }
  function drainChore() {
    if (mktNoSend()) return false;
    if (Date.now() < (vget('drainNext', 0) || 0) || !drainWanted()) return false;
    vset('drainNext', Date.now() + rand(...DRAIN_EVERY) * 60000);
    const mc = (jget('mktCfg', {}).v || {})[DID] || {};
    if (mc.mode === 'off') return false;                                  // „Nesiųsti“ lange „Turgus“ – gerbiam
    const vs = ownVillageList(), hd = (supplyHammer() || (hammerQFull() ? hammerList()[0] : null) || {}).did, tv = vs.find(v => v.did === hd);   // v22.74; v23.29: HAMMER eilės pilnos – LIKUTIS po karių gamybos vis tiek į HAMMER (jis perteklių naudoja katapultoms)
    if (!tv || tv.x === null || attackSoon(String(hd), 60)) return false;
    const st = stockInfo(); if (!st.cw) return false;
    const room = destRoom(hd, 0.95, 45);                                    // v23.29: HAMMER nebeišdalina – pildom iki 95 % (perteklių jis sunaudoja katapultoms)
    if (!room) { setStatus(`kaimas pastatytas → „${tv.name}“: jo sandėlio duomenys seni – laukiu`); return false; }
    const keep = drainKeep(st);
    const send = [0, 1, 2, 3].map(k => Math.max(0, Math.min(room[k], Math.floor(st.have[k] - keep[k]))));
    if (send.reduce((a, b) => a + b, 0) < SUPPLY_MIN) { setStatus(`kaimas pastatytas → „${tv.name}“: siųsti dar nėra ko (palieku ${keep.join('/')}, „${tv.name}“ priims ${room.join('/')})`); return false; }
    log(`KAIMAS PASTATYTAS → „${tv.name}“: ${send.join('/')} (palieku ${keep.join('/')})`);
    setStatus(`kaimas pastatytas – siunčiu į „${tv.name}“ ${send.join('/')}`);
    jset('supplyPlan', { did: String(hd), x: tv.x, y: tv.y, send: send.slice(0, 3), crop: send[3], route: true });
    startChore('supply', '/build.php?gid=17&t=5');
    return true;
  }
  // ---- HAMMER GRŪDŲ ATSARGA (v21.60): HAMMER kaime (kuris nuolat gamina karius ir valgo) grūdų turi užtekti ≥ CROP_HAMMER_H val. jo valgymui:
  //      tikslas = valandos × (−grūdų balansas /val.), ≤ 90 % klėties. Kitų kaimų siuntimas – tik trūkstamas kiekis (įskaitant pakeliui esančius siuntinius).
  //      Balansas (lentelės grūdų eilutė) jau įskaito visų HAMMER karių valgymą, todėl atskirai karių skaičiuoti nereikia ----
  function cropGap(dest, hours, maxAgeMin) {
    const t = (jget('villStock', {}) || {})[String(dest)], now = Date.now();
    if (!t || !t.cg || !t.have || !t.prod || t.prod.length < 4 || now - t.ts > maxAgeMin * 60000) return null;
    const vs = ownVillageList(), b = vs.find(v => v.did === String(dest));
    let way = 0;
    for (const e of jget('sentLog', [])) {                                  // kaip destRoom: siuntiniai, kurie sandėlio matymo metu dar nebuvo atvykę
      if (e.to !== String(dest)) continue;
      const f = vs.find(v => v.did === e.from), dist = f && b && f.x !== null && b.x !== null ? Math.hypot(f.x - b.x, f.y - b.y) : 30;
      if (e.ts + (dist / MERCH_SPEED) * 3600000 + 5 * 60000 > t.ts) way += (e.amt || [])[3] || 0;
    }
    const net = t.prod[3] || 0, deficit = Math.max(0, -net), h = (now - t.ts) / 3600000;
    const target = Math.min(Math.floor(0.9 * t.cg), Math.ceil(hours * deficit));
    const est = Math.max(0, Math.min(t.cg, t.have[3] + net * h));            // su neigiamu balansu atsargos mažėja (destRoom čia neigiamos gamybos nežiūri)
    return { net, deficit, target, est, way, gap: Math.max(0, Math.floor(target - est - way)) };
  }
  function cropFeedChore() {
    if (!SUPPLY || ROLE === 'HAMMER' || mktNoSend() || Date.now() < (vget('cropFeedNext', 0) || 0)) return false;
    const vs = ownVillageList();
    const hv = hammerList().filter(h => h.x !== null && String(h.did) !== String(DID) && (() => { const g0 = cropGap(h.did, CROP_HAMMER_H, CROP_DATA_MAX_MIN); return g0 && g0.gap >= CROP_FEED_MIN; })()).sort((a, b) => hammerScore(a, DID) - hammerScore(b, DID))[0] || hammerList()[0];   // v22.75: artimiausias HAMMER, kuriam trūksta grūdų   // v22.74: HAMMER, kuriam trūksta grūdų
    if (!hv || hv.x === null || String(hv.did) === String(DID)) return false;
    const mc = ((jget('mktCfg', {}) || {}).v || {})[DID] || {};
    if (mc.mode === 'off' || mc.crop === false || (mc.mode === 'manual' && mc.to && String(mc.to) !== String(hv.did))) return false;   // „Nesiųsti“ / grūdų nesiųsti / ranka nukreiptas kitur – gerbiam
    if (newvActive(DID) || attackSoon(String(hv.did), 60)) return false;
    vset('cropFeedNext', Date.now() + rand(...CROP_FEED_EVERY) * 60000);
    const g = cropGap(hv.did, CROP_HAMMER_H, CROP_DATA_MAX_MIN);
    if (!g || g.gap < CROP_FEED_MIN) return false;
    const st = stockInfo(); if (!st.cg) return false;
    const own = cropNet(), ownDef = own !== null && own < 0 ? -own : 0;
    let tres = 0; try { tres = trainReserve()[3] || 0; } catch (e) {}
    const keep = Math.max(Math.ceil(CROP_FEED_KEEP * st.cg), Math.ceil(CROP_HAMMER_H * ownDef), tres);   // sau: ≥35 % klėties, 8 val. savo valgymui, rezervas kariams
    const send = Math.min(g.gap, Math.floor(st.have[3] - keep));
    if (send < CROP_FEED_MIN) return false;
    log(`HAMMER GRŪDAI: „${hv.name}“ balansas ${g.net}/val., reikia ${g.target} (≥ ${CROP_HAMMER_H} val.), yra ~${Math.round(g.est)} + pakeliui ${g.way} → siunčiu ${send} grūdų (palieku ≥ ${keep})`);
    setStatus(`siunčiu grūdus „${hv.name}“: ${send} (HAMMER atsarga ${CROP_HAMMER_H} val.)`);
    jset('supplyPlan', { did: String(hv.did), x: hv.x, y: hv.y, send: [0, 0, 0], crop: send, route: true });
    startChore('supply', '/build.php?gid=17&t=5');
    return true;
  }
  // v22.06: STATYBŲ RĖMIMAS (jungiklis lange „Turgus“): kai kaimui trūksta resursų kitam plano pastatui, jų atsiunčia kaimas, kuris tos žaliavos turi DAUGIAUSIA
  // (atskaičius jo paties rezervą). Siunčiama tik trūkstama dalis, atsižvelgiant į pakeliui esančius siuntinius ir gavėjo sandėlio talpą.
  const BLD_FEED_KEEP = 0.25, BLD_FEED_KEEP_HAMMER = 0.50, BLD_FEED_MIN = 300, BLD_FEED_EVERY = [3, 6], BLD_FEED_FRESH_MIN = 90, BLD_FEED_WAY_MIN = 60, BLD_FEED_SELF_H = 0.5;   // gavėjas pats prigamins per ≤ 30 min. – nesiunčiam
  const bldFeedOn = () => GM_getValue('bldFeedOn', '') === '1';
  function bldFeedChore() {
    if (!bldFeedOn() || mktNoSend()) return false;
    { const mc = jget('mktCfg', {}); if ((((mc.v || {})[DID]) || {}).mode === 'off') return false; }
    if (Date.now() < (vget('bldFeedNext', 0) || 0)) return false;
    noteStock();
    const now = Date.now(), vs = allVillages(), stock = jget('villStock', {}) || {}, bn = jget('bNeed', {}) || {}, roles = (() => { try { return roleMapGet(); } catch (e) { return {}; } })();
    const fdone = jget('fieldsDone', {}) || {};
    const keepOf = (did, s) => { const role = roles[did] || 'RESOURCE', fd = fdone[did]; const f = role === 'HAMMER' ? BLD_FEED_KEEP_HAMMER : (role === 'RESOURCE' && fd && fd.done && now - fd.ts < 24 * 3600000) ? 0 : BLD_FEED_KEEP; return [0, 1, 2, 3].map(k => Math.ceil(f * (k < 3 ? s.cw : s.cg))); };   // v22.12: pilnai pastatytas DEF kaimas (laukai IR pastatai) – iki 0 %
    const estHave = s => { const h = (now - (s.ts || now)) / 3600000; return [0, 1, 2, 3].map(k => Math.min(k < 3 ? s.cw : s.cg, Math.max(0, (s.have || [])[k] || 0) + Math.max(0, ((s.prod || [])[k] || 0) * h))); };
    const st = stockInfo(), myKeep = keepOf(String(DID), st), tres = trainReserve();
    const own = bn[String(DID)];
    const myFree = [0, 1, 2, 3].map(k => Math.floor(st.have[k] - Math.max(myKeep[k], tres[k] || 0, own ? own.cost[k] : 0)));
    const way = {}; for (const e of (jget('sentLog', []) || [])) if (now - e.ts < BLD_FEED_WAY_MIN * 60000) { const w = way[e.to] = way[e.to] || [0, 0, 0, 0]; (e.amt || []).forEach((v, k) => { w[k] += v || 0; }); }
    let best = null;
    for (const [r, n] of Object.entries(bn)) {
      if (r === String(DID) || !vs.includes(r) || !n || now - n.ts > BLD_FEED_FRESH_MIN * 60000 || n.x == null || attackSoon(r, 60)) continue;
      const rs = stock[r], w = way[r] || [0, 0, 0, 0];
      if (rs && rs.prod && n.need.every((q, k) => q <= 0 || ((rs.prod[k] || 0) > 0 && q / rs.prod[k] <= BLD_FEED_SELF_H))) continue;   // pats greitai prigamins
      const send = [0, 0, 0, 0];
      for (let k = 0; k < 4; k++) {
        let rem = Math.max(0, n.need[k] - w[k]);
        if (rs) rem = Math.min(rem, Math.max(0, Math.floor((k < 3 ? rs.cw : rs.cg) - estHave(rs)[k] - w[k])));   // ne daugiau, nei telpa gavėjui
        if (rem <= 0 || myFree[k] <= 0) continue;
        // ar ŠIS kaimas turi daugiausia laisvos šios žaliavos (iš visų kaimų, išskyrus gavėją)?
        const mine = myFree[k];
        const richer = vs.some(v => { if (v === String(DID) || v === r) return false; const s = stock[v]; if (!s || now - s.ts > 3 * 3600000) return false; return estHave(s)[k] - keepOf(v, s)[k] - (bn[v] ? bn[v].cost[k] : 0) > mine * 1.1; });
        if (richer) continue;
        send[k] = Math.min(rem, mine);
      }
      const tot = send.reduce((a, b) => a + b, 0);
      if (tot >= BLD_FEED_MIN && (!best || tot > best.tot)) best = { r, n, send, tot };
    }
    if (!best) return false;
    vset('bldFeedNext', now + rand(...BLD_FEED_EVERY) * 60000);
    actLog(`STATYBŲ RĖMIMAS: „${(ownVillageList().find(v => v.did === best.r) || {}).name || best.r}“ trūksta (${best.n.desc}) – siunčiu ${best.send.join(' / ')}`);
    jset('supplyPlan', { did: best.r, x: best.n.x, y: best.n.y, send: best.send.slice(0, 3), crop: best.send[3], bld: true });
    startChore('supply', '/build.php?gid=17&t=5');
    return true;
  }
  function supplyChore() {
    noteStock();
    if (mktNoSend()) return false;                                         // turgavietė išjungta mygtuku
    if (shipOrderChore()) return true;                                     // tavo nurodyti kiekiai – pirmiau už viską
    if (!SUPPLY || Date.now() < (vget('supplyNext', 0) || 0)) return false;
    const vs = allVillages(), i = vs.indexOf(String(DID));
    {                                                                      // TURGAUS nustatymai (lango „Turgus“) – pirmiau už automatiką
      const mc = jget('mktCfg', {}), my = (mc.v || {})[DID] || { mode: 'auto' };
      if (my.mode === 'off') return false;
      if (my.mode === 'manual' && my.to) return routeSend(my.to, my, mc);
      if (mc.prio && vs.includes(String(mc.prio))) {
        if (String(mc.prio) === String(DID)) return false;                 // prioritetinis kaimas pats nieko neatiduoda
        return routeSend(mc.prio, my, mc);
      }
    }
    // 1) LAUKŲ SPURTAS: kitas kaimas kelia paskutinius laukus iki 10 – remia VISI kaimai (pats spurtuojantis – ne)
    {
      const all = jget('supplyNeeds', {});
      if (!(all[DID] || {}).push && avgFieldsNC() >= PUSH_DONOR_AVG) {      // jauni kaimai (laukai < 8) patys auga – neremia
        const pt = Object.entries(all).filter(([d, n]) => d !== String(DID) && vs.includes(d) && n.push && Date.now() - n.ts < 90 * 60000 && !attackSoon(d, 60))
          .sort((a, b) => b[1].need.reduce((p, q) => p + q, 0) - a[1].need.reduce((p, q) => p + q, 0))[0];
        if (pt) {
          const st = stockInfo(), n = pt[1];
          const send = [0, 1, 2].map(k => Math.max(0, Math.min(n.need[k], Math.floor(st.have[k] - PUSH_KEEP * st.cw))));
          const crop = Math.max(0, Math.min(n.need[3] || 0, Math.floor(st.have[3] - PUSH_KEEP_CROP * st.cg)));
          if (send.reduce((a, b) => a + b, 0) + crop >= SUPPLY_MIN) {
            vset('supplyNext', Date.now() + rand(...SUPPLY_EVERY) * 60000);
            log(`Laukų spurtas: siunčiu į ${n.x}|${n.y} – ${send.join('/')} + grūdai ${crop}`);
            jset('supplyPlan', { did: pt[0], x: n.x, y: n.y, send, crop });
            startChore('supply', '/build.php?gid=17&t=5');
            return true;
          }
        }
      }
    }
    if (i < 0 || i + 1 >= vs.length) return false;                     // paskutinis (naujausias) kaimas nieko neremia
    const toDid = vs[i + 1];                                             // remiamas TIK kitas kaimas grandinėje
    const n = jget('supplyNeeds', {})[toDid];
    if (!n || Date.now() - n.ts > 90 * 60000 || attackSoon(String(toDid), 60)) return false;
    const myAvg = avgFieldsNC();
    const theirAvg = n.avg != null ? n.avg : ((jget('villAvgF', {})[toDid] || {}).avg || 0);
    if (theirAvg >= myAvg) {                                             // pasivijo (ar aplenkė) rėmėją – rėmimas sustoja
      if (Date.now() >= (vget('supplyStopLog', 0) || 0)) { vset('supplyStopLog', Date.now() + 3 * 3600000); log(`Rėmimas sustabdytas: kaimo ${toDid} laukai (${theirAvg.toFixed(1)}) ≥ šio (${myAvg.toFixed(1)})`); }
      return false;
    }
    const st = stockInfo();
    const send = [0, 1, 2].map(k => Math.max(0, Math.min(n.need[k], Math.floor(st.have[k] - SUPPLY_KEEP * st.cw))));
    if (send.reduce((a, b) => a + b, 0) < SUPPLY_MIN) return false;
    vset('supplyNext', Date.now() + rand(...SUPPLY_EVERY) * 60000);
    jset('supplyPlan', { did: toDid, x: n.x, y: n.y, send });
    startChore('supply', '/build.php?gid=17&t=5');
    return true;
  }
  async function onSupply() {
    GM_setValue('chore', '');
    await sleep(rand(2500, 4500));
    const p = jget('supplyPlan', null);
    const c = document.querySelector('#build') || document.body;
    const txt = clean(c.innerText);
    const fm = txt.match(/Prekeiviai:?\s*(\d+)\s*\/\s*(\d+)/i), capM = parseInt(((txt.match(/Prekeivio talpa:?\s*([\d.,\s]+)/i) || [])[1] || '0').replace(/\D/g, ''), 10) || 0;
    const room = (fm ? +fm[1] : 0) * capM;
    const ix = c.querySelector('input[name=x]'), iy = c.querySelector('input[name=y]');
    const ins = ['lumber', 'clay', 'iron', 'crop'].map(n => c.querySelector(`input[name=${n}]`));
    if (!p || !ix || !iy || ins.slice(0, 3).some(i => !i) || !room) { setStatus('resursų siuntimas: forma kitokia / nėra prekeivių'); return finishChore(); }
    let send = [...p.send.slice(0, 3), p.crop || 0], tot = send.reduce((a, b) => a + b, 0);
    if (tot > room) send = send.map(v => Math.floor(v * room / tot));            // tilpti į laisvus prekeivius
    // v22.34: žaidimas paskirties kaimą ieško tik koordinačių laukeliui PRARADUS FOKUSĄ (blur / focusout) – be to „Žaidėjas: -“ ir mygtukas lieka pilkas
    const blurIt = el => { el.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); el.dispatchEvent(new FocusEvent('blur')); };
    setInput(ix, String(p.x)); blurIt(ix); await sleep(rand(300, 700)); setInput(iy, String(p.y)); blurIt(iy); await sleep(rand(800, 1500));
    for (let i = 0; i < 4; i++) { if (ins[i] && (i < 3 || send[3] > 0)) { setInput(ins[i], String(send[i])); blurIt(ins[i]); await sleep(rand(200, 600)); } }
    const outCnt = () => { const m = clean((document.querySelector('#build') || document.body).innerText).match(/Išvykstantys pristatymai\s*(\d+)/i); return m ? +m[1] : null; };
    const out0 = outCnt();
    const findBtn = () => [...c.querySelectorAll('button')].find(b => /send/.test(b.className) && !b.disabled && !/disabled/.test(b.className));
    let btn = null;
    for (let k = 0; k < 16 && !(btn = findBtn()); k++) { if (k === 6) { blurIt(ix); blurIt(iy); } await sleep(500); }   // paskirties paieška – iki ~8 s
    if (!btn) {
      const t2 = clean(c.innerText).replace(/\s+/g, ' ');
      const pl = (t2.match(/Žaidėjas:\s*(\S+)/) || [])[1] || '?', tot = (t2.match(/Viso:\s*([\d\s.,]+\/\s*[\d\s.,]+)/) || [])[1] || '?';
      log(`Resursų siuntimas į ${p.x}|${p.y} NEPAVYKO: mygtukas neaktyvus (paskirtis: ${pl}, viso: ${tot.trim()}, siųsta ${send.join('/')}, prekeivių talpa ${room})`);
      setStatus(`resursų siuntimas į ${p.x}|${p.y}: mygtukas neaktyvus (paskirtis „${pl}“)`); return finishChore();
    }
    const slTs = Date.now();                                               // v22.34: įrašas – PRIEŠ paspaudimą (jei puslapis persikrautų, kitas ciklas nesiųstų antrą kartą); nepavykus – pašalinamas
    { const sl = jget('sentLog', []).filter(e => Date.now() - e.ts < 24 * 3600000); sl.push({ from: String(DID), to: String(p.did || ''), amt: send.slice(0, 4), ts: slTs }); jset('sentLog', sl.slice(-60)); }
    hClick(btn);
    await sleep(rand(1500, 2500));
    const conf = [...document.querySelectorAll('button')].find(b => b.offsetParent && /green/.test(b.className) && !/disabled/.test(b.className) && /siųsti|patvirtinti|send|confirm/i.test(b.textContent) && b !== btn);
    if (conf) { hClick(conf); await sleep(rand(1500, 2500)); }
    { let ok = out0 === null; for (let k = 0; k < 12 && !ok; k++) { const o = outCnt(); if (o !== null && o > out0) ok = true; else await sleep(500); }   // v22.34: ar tikrai išvyko (išvykstančių pristatymų padaugėjo)
      if (!ok) { log(`Resursų siuntimas į ${p.x}|${p.y}: paspausta, bet išvykstančių pristatymų nepadaugėjo (${out0}) – laikau neišsiųsta`); setStatus(`resursų siuntimas į ${p.x}|${p.y}: neišsiųsta`); jset('sentLog', jget('sentLog', []).filter(e => e.ts !== slTs)); return finishChore(); } }
    if (!p.dump) { const needs = jget('supplyNeeds', {}); delete needs[p.did]; jset('supplyNeeds', needs); }
    if (p.bld) { const bn = jget('bNeed', {}) || {}; delete bn[p.did]; jset('bNeed', bn); }   // v22.06: gavėjo poreikis bus perskaičiuotas, kai jis bus aplankytas
    if (p.ord) shipOrderSent(p.ord, send.slice(0, 4));
    if (p.bud) { const b = vget('mktBud', null); if (b && b.r) { b.r = b.r.map((v, k) => Math.max(0, v - (send[k] || 0))); vset('mktBud', b); } }   // išsiųsta gamybos dalis
    log(`${p.dump ? 'Gelbėjimas: ' : ''}Resursai išsiųsti į ${p.x}|${p.y}: mediena ${send[0]}, molis ${send[1]}, geležis ${send[2]}, grūdai ${send[3] || 0}`);
    setStatus(`išsiųsta į ${p.x}|${p.y}: ${send.join(' / ')}`);
    finishChore();
  }
  // Langelio savininkas ir aljansas iš žemėlapio langelio informacijos („Aljansas:“, „Priklauso:“)
  async function tileOwner(x, y) { const i = onKarte() ? await tileFetch(x, y) : tileCached(x, y, 15); return i ? { ally: i.ally, player: i.player } : null; }
  // Žemėlapio langelio ataskaitų istorija: mūsų žvalgas/kariai žuvo per 24 val.? → { ts } arba null
  async function recentDeath(x, y) { const i = onKarte() ? await tileFetch(x, y) : tileCached(x, y, 15); return i && i.death ? i.death : null; }
  async function onRaidSend() {
    if (chorePending('raidDone')) { GM_setValue('chore', ''); await sleep(rand(1500, 3000)); return finishChore(); }
    if (chorePending('raidConfirm')) {
      GM_setValue('chore', '');
      await sleep(rand(2000, 4000));
      const vis = [...document.querySelectorAll('button')].filter(b => b.offsetParent && !b.disabled);
      const btn = vis.find(b => /^\s*(confirm|bestätigen|patvirtinti)\s*$/i.test(b.textContent));
      if (!btn) { setStatus('plėšimas: patvirtinimo nėra (gal taikinys apsaugotas)'); const t = jget('raidTarget', null); if (t) { const raids = jget('raids', {}); const k = t.x + '|' + t.y; raids[k] = { ...(raids[k] || {}), block: Date.now() + 24 * 3600000 }; jset('raids', raids); } return finishChore(); }
      GM_setValue('chore', 'raidDone'); GM_setValue('choreTs', Date.now()); GM_setValue('navTs', Date.now());
      hClick(btn);
      const t = jget('raidTarget', null);
      if (t && t.troops && t.troops.t11) heroAttackSent();                  // puolimas su herojumi – skaičiuojamas nuotykių eilei
      log('Plėšimas išsiųstas:', t);
      setStatus(`išsiųsta: ${t ? Object.entries(t.troops).map(([u, n]) => n + (u === 't4' ? ' žvalg.' : u === 't1' ? ' legion.' : u === 't3' ? ' imperion.' : u === 't11' ? ' herojus' : ' EI')).join(', ') + ' → ' + t.player + ' ' + t.x + '|' + t.y : ''}`);
      return;
    }
    GM_setValue('chore', '');
    await sleep(rand(2500, 5000));
    if (waveHold(DID)) { log('Siuntimas atšauktas: bangos karių rezervas'); setStatus('bangos rezervas – siuntimas atšauktas'); return finishChore(); }
    const t = jget('raidTarget', null);
    // Paskutinė apsauga prieš siunčiant į ŽAIDĖJO kaimą: žemėlapio langelio ataskaitų istorija. Jei ten mūsų žvalgas žuvo (≤ 24 val.) – nesiunčiam
    if (t && !t.reinf && !/išvedimas/.test(t.name || '') && !/oaz/i.test(t.player || '')) {
      // langelio duomenys imami TIK žemėlapyje: jei kopija sena – pirma žemėlapis (atskiras žingsnis), po to grįžtam čia
      if (needMap([[t.x, t.y]], { name: 'raidSend', url: PATHN(location.pathname) + LOCS() }, 10)) return;
      // Paskutinė apsauga: DABARTINIS kaimo savininkas ir aljansas (žemėlapio duomenys gali būti pasenę – kaimas užkariautas, žaidėjas perėjo į kitą aljansą)
      try {
        const own = await tileOwner(t.x, t.y);
        if (own && isMyAlly({ ally: own.ally, player: own.player })) {
          const farms = jget('farms', {}); for (const fk of Object.keys(farms)) if (farms[fk].x === t.x && farms[fk].y === t.y) { farms[fk].ally = own.ally; if (own.player) farms[fk].player = own.player; }
          jset('farms', farms);
          log(`Siuntimas atšauktas: ${t.x}|${t.y} („${t.name || ''}“) dabar priklauso ${own.player || '?'} [${own.ally}] – draugai / „nepulti“ sąrašas`);
          setStatus(`atšaukta: ${t.x}|${t.y} – [${own.ally}] nepuolam`);
          return finishChore();
        }
      } catch (e) {}
      try {
        const dead = await recentDeath(t.x, t.y);
        if (dead) {
          const raids = jget('raids', {}), k = t.x + '|' + t.y, st = raids[k] || { good: 0, bad: 0 };
          const fm = jget('farms', {})[k], pop = fm && fm.hist && fm.hist.length ? (fm.hist[fm.hist.length - 1] || [0, 0])[1] : 0;
          st.scoutDead = true; st.deadPop = pop; st.deadUntil = dead.ts + 24 * 3600000; st.block = st.deadUntil; raids[k] = st; jset('raids', raids);
          log(`Siuntimas atšauktas: ${k} („${t.name || ''}“) – ten mūsų kariai/žvalgas žuvo ${hhmm(dead.ts)}; taikinys išimtas iki ${hhmm(st.deadUntil)}`);
          setStatus(`atšaukta: ${k} – ten žuvo mūsų žvalgas`);
          return finishChore();
        }
      } catch (e) {}
    }
    // Paskutinė apsauga: į kaimą artėja puolimas – gynėjai (legionieriai, pretorionai) į reidus neišeina (pastiprinimas – gali)
    if (t && !t.reinf && t.troops && defHome()) {
      for (const u of DEF_UNITS) delete t.troops[u];
      if (!Object.keys(t.troops).length) { log('Siuntimas atšauktas: gynėjai lieka namie (puolimas artėja arba gynėjai reiduose išjungti)'); setStatus('puolimas artėja – gynėjai lieka'); return finishChore(); }
    }
    const ok = document.querySelector('form button[name=ok], form button[type=submit]');
    const raid = document.querySelector(`input[name=eventType][value="${t && t.reinf ? 5 : t && t.attack ? 3 : 4}"]`);   // 5 – pastiprinimas, 3 – puolimas (numušti gynybą), 4 – reidas
    if (!t || !ok || !raid) { setStatus('plėšimas: siuntimo forma kitokia'); return finishChore(); }
    let put = 0;
    for (const [u, n0] of Object.entries(t.troops)) {
      const inp = document.querySelector(`input[name="troop[${u}]"]`);
      const avail = inp && !inp.disabled ? parseInt(clean((inp.closest('td') || inp.parentElement).textContent).replace(/[^\d]/g, ''), 10) || 0 : 0;   // „/ N“ – kiek tikrai yra namie
      let n = n0 === 'max' ? avail : Math.min(+n0 || 0, avail);           // niekada daugiau nei yra (kitaip žaidimas atmeta visą siuntimą)
      if (!n) { if (n0 === 'max' || u === 't11' || (u === 't4' && Object.keys(t.troops).length > 1) || /išvedimas/.test(t.name || '')) continue; setStatus('plėšimas: karių nėra namie'); return finishChore(); }
      if (t.attack && n0 !== 'max' && n < +n0) { log(`Puolimas atšauktas: reikia ${n0} ${u}, namie tik ${n} – mažesnis būrys pralaimėtų`); setStatus('puolimas atšauktas: per mažai karių namie'); return finishChore(); }
      setInput(inp, String(n)); put++; await sleep(rand(400, 900));
    }
    if (!put) { setStatus('siuntimas: karių namie nėra'); return finishChore(); }
    hClick(raid); await sleep(rand(600, 1400));
    GM_setValue('chore', 'raidConfirm'); GM_setValue('choreTs', Date.now()); GM_setValue('navTs', Date.now());
    hClick(ok);
  }
  // ---- Aljanso „Užpuolimai“ (/alliance/reports): ką puola aljanso nariai. Iš ten – gynėjai ir grobis BE savo žvalgų,
  //      plius nauji fermų kandidatai (kaimai, iš kurių aljansiečiai neša grobį be nuostolių) ----
  // žemėlapio langelio numeris → koordinatės (žemėlapis 401×401, nuo −200 iki 200)
  const dToXY = d => ({ x: ((d - 1) % 401) - 200, y: 200 - Math.floor((d - 1) / 401) });
  // ---- v22.80: APYLINKIŲ ATASKAITOS (/report/surrounding): „Žaidėjo X gyvenvietėje Y įvyko mūšis“. Kaimas, kuriame per SURR_WIN_H val. įvyko ≥ SURR_MIN
  // mūšių, – kažkieno ferma (kiti jį nuolat plėšia) → fermų kandidatas (kaip aljanso ferma): kortelė tikrinama pirmiau, po to – įprasta žvalgyba / saugumo
  // patikra (vlSafe). Mūšio baigties ataskaita nerodo, todėl pats kandidatas be žvalgybos nepuolamas. Oazės ir užkariavimai praleidžiami.
  const SURR_ON = true, SURR_PAGES = 3, SURR_MIN = 2, SURR_WIN_H = 24, SURR_KEEP_H = 48;
  function surroundScan() {
    if (!SURR_ON) return;
    const farms = jget('farms', {}), sr = jget('surr', {}) || {}, now = Date.now(), myUid = String(GM_getValue('myUid', '') || '');
    const byXY = {}; for (const [d, f] of Object.entries(farms)) byXY[f.x + '|' + f.y] = d;
    let rows = 0, added = [];
    for (let pg = 1; pg <= SURR_PAGES; pg++) {
      const d = navDoc('/report/surrounding' + (pg > 1 ? '?page=' + pg : ''), 50);
      if (!d) break;
      const tr = [...d.querySelectorAll('table.reportSurround tbody tr, table.row_table_data tbody tr')];
      if (!tr.length) break;
      let old = false;
      for (const r of tr) {
        const sub = r.querySelector('td.sub'), co = r.querySelector('td.coords a[href]'), dat = r.querySelector('td.dat');
        if (!sub || !co || !dat) continue;
        if (![...sub.querySelectorAll('a[href]')].some(a => /\/map\?d=|karte\.php\?d=/.test(a.getAttribute('href') || ''))) continue;
        if (!/mūš|battle|Kampf|combat/i.test(clean(sub.textContent))) continue;   // gyvai: „X įkūrė gyvenvietę Y“ irgi su kaimo nuoroda – ne mūšis   // tik mūšis kaime (oazė / užkariavimas – be kaimo nuorodos)
        const m = (co.getAttribute('href') || '').match(/x=(-?\d+)&(?:amp;)?y=(-?\d+)/); if (!m) continue;
        const ts = reportTs(clean(dat.textContent)); if (!ts) { old = true; continue; }   // senesnė nei vakar – toliau nebeskaitom
        if (now - ts > SURR_WIN_H * 3600000) { old = true; continue; }
        rows++;
        const k = (+m[1]) + '|' + (+m[2]), pid = ((sub.querySelector('a[href*="/profile/"]') || {}).getAttribute?.('href') || '').replace(/\D/g, '');
        if (pid && pid === myUid) continue;                                 // mano kaimas
        const e = sr[k] || { ts: [] };
        if (!e.ts.includes(ts)) e.ts.push(ts);
        e.ts = e.ts.filter(t => now - t < SURR_WIN_H * 3600000).sort((a, b) => b - a).slice(0, 20); e.pid = pid; sr[k] = e;
      }
      if (old) break;
    }
    for (const [k, e] of Object.entries(sr)) {
      e.ts = (e.ts || []).filter(t => now - t < SURR_KEEP_H * 3600000); if (!e.ts.length) { delete sr[k]; continue; }
      const n = e.ts.filter(t => now - t < SURR_WIN_H * 3600000).length, did = byXY[k], f = did && farms[did];
      if (!f || n < SURR_MIN || isMyAlly(f) || /WW Village/i.test(f.name || '')) continue;
      const fresh = !(f.surrFarm && now - f.surrFarm < SURR_KEEP_H * 3600000);
      f.surrFarm = now; f.surrLast = e.ts[0]; f.surrN = n; farms[did] = f;
      if (fresh) added.push(`${k} ${f.player || '?'} (${n} mūšiai)`);
    }
    jset('surr', sr); jset('farms', farms);
    if (rows) log(`Apylinkės: mūšių kaimuose per ${SURR_WIN_H} val. ${rows}` + (added.length ? ` | nauji fermų kandidatai: ${added.join(' ; ')}` : ''));
  }
  async function allyReportsChore() {
    if (!ALLY_INTEL || !MILITARY_ROLES.includes(ROLE) || Date.now() < (GM_getValue('allyRepNext', 0) || 0)) return;
    GM_setValue('allyRepNext', Date.now() + rand(...ALLY_REP_EVERY) * 60000);
    try { surroundScan(); } catch (e) { log('Apylinkių ataskaitų klaida:', e && e.message); }
    try {
      const seen = jget('allyRepSeen', []), raids = jget('raids', {}), farms = jget('farms', {});
      const rOrigA = Object.fromEntries(Object.entries(raids).map(([k, v]) => [k, JSON.stringify(v)]));
      const v = vget('xy', null);
      let details = 0, added = 0, intel = 0;
      // Sąraše (patikrinta): „Žaidėjas užpuolė reidu / atakavo / ištyrė Taikinys – laikas“. „Gamta“ – oazės, „Natars“ – natarai: praleidžiam
      for (let pg = 1; pg <= ALLY_REP_PAGES && details < 15; pg++) {
        const d = navDoc('/alliance/reports?page=' + pg, 45);             // aljanso ataskaitų sąrašas – ATIDAROMAS
        if (!d) break;
        const rows = [...d.querySelectorAll('table tbody tr')];
        if (!rows.length) break;
        for (const r of rows) {
          if (details >= 15) break;
          const a = [...r.querySelectorAll('a')].map(x => x.getAttribute('href') || '').find(isRepHref);
          if (!a) continue;
          const txt = clean(r.textContent).replace(/\s+/g, ' ').trim();
          if (/Gamta|oaz|oasis/i.test(txt)) continue;                    // natarų ataskaitos – naudingos (jų kaimai – taikiniai)
          const key = a.slice(0, 60);
          if (seen.includes(key)) continue;
          const href = a.startsWith('?') ? '/report' + a : a;
          const dd2 = await repDoc(href);
          details++;
          if (!dd2) continue;                                               // dar neatidaryta – eilėje; nežymim perskaityta
          seen.push(key);
          const defBox = dd2.querySelector('.role.defender') || dd2;
          const tl = [...defBox.querySelectorAll('a[href*="karte.php?d="]')].map(x => +((x.getAttribute('href').match(/d=(\d+)/) || [])[1] || 0)).find(Boolean);
          if (!tl) continue;
          const { x: tx, y: ty } = dToXY(tl), k = tx + '|' + ty;
                    const [dd, pr] = [await reportDefenders(href), await reportProfit(href)];
          const st = raids[k] || { good: 0, bad: 0 };
          st.ally = { def: dd ? dd.def : null, defInf: dd ? dd.defInf : null, units: dd ? dd.units : null, loot: pr ? pr.loot : null, lost: pr ? pr.lost : null, ts: Date.now() };
          if (dd) { st.def = dd.def; st.defInf = dd.defInf; st.defUnits = dd.units; st.defTs = Date.now(); st.scouted = st.scouted || Date.now(); st.scoutRes = st.scoutRes ?? 1; st.clear = dd.units > 0; intel++; }
          raids[k] = st;
          // aljansiečiai iš ten neša grobį be (didelių) nuostolių → fermos kandidatas
          const f = Object.values(farms).find(x => x.x === tx && x.y === ty);
          if (f && pr && pr.loot > 0 && (!pr.lost || pr.loot >= RAID_PROFIT_RATIO * pr.lost) && !isMyAlly(f)) {
            f.allyFarm = Date.now(); added++;
            if (st.scoutDead) {                                               // mūsų žvalgas ten žuvo, bet aljansiečiai sėkmingai plėšia – vėl taikinys
              st.scoutDead = false; if (st.block === st.deadUntil) st.block = 0; st.deadUntil = 0; st.bad = 0; st.liftTs = Date.now();
              log(`Aljanso ataskaita: ${k} – aljansiečiai plėšia sėkmingai (grobis ${pr.loot}, nuostolis ${pr.lost || 0}) – žvalgo žūties draudimas panaikintas`);
            }
          }
          log(`Aljanso ataskaita: ${k} – gynėjų ${dd ? dd.units : '?'}, grobis ${pr ? pr.loot : '?'}${f ? '' : ' (kaimas dar ne mūsų sąraše)'}`);
        }
      }
      raidsMerge(raids, rOrigA); jset('farms', farms); jset('allyRepSeen', seen.slice(-600));
      if (details) log(`Aljanso ataskaitos: perskaityta ${details}, gynyba sužinota ${intel}, fermų pažymėta ${added}`);
    } catch (e) { log('Aljanso ataskaitų klaida:', e && e.message); }
  }
  // ---- PELNO SUVESTINĖ: iš ataskaitų – kiek per 24 val. pagrobta ir kiek prarasta (kariai resursais), atskirai kaimams/oazėms/natarams ir gynybai ----
  async function statsChore() {
    if (Date.now() < (GM_getValue('statNext', 0) || 0)) return;
    GM_setValue('statNext', Date.now() + rand(15, 25) * 60000);
    const own = ownVillageList().map(v => v.name).filter(Boolean);
    const st = jget('stats', []), seen = new Set(st.map(e => e.id));
    const nv = e => parseInt(clean(e.textContent).replace(/\D/g, ''), 10) || 0;
    let opened = 0;
    try {
      for (let pg = 1; pg <= 4 && opened < 25; pg++) {
        const d = navDoc('/report?page=' + pg, 30, pg <= 2);              // tie patys sąrašo puslapiai kaip ataskaitoms; 3–4 – tik jei jau atidaryti
        if (!d) break;
        const rows = [...d.querySelectorAll('table tbody tr')];
        if (!rows.length) break;
        let old = false;
        for (const r of rows) {
          const txt = clean(r.textContent).replace(/\s+/g, ' ').trim();
          const a = [...r.querySelectorAll('a')].map(x => x.getAttribute('href') || '').find(isRepHref); if (!a) continue;
          const id = (a.match(/id=([^&]+)/) || [])[1]; if (!id || seen.has(id)) continue;
          const ts = reportTs(txt); if (!ts) { old = true; continue; }                          // senesnė nei vakar – nebedomina
          const mOff = own.find(n => txt.startsWith(n + ' užpuolė') || txt.startsWith(n + ' atakavo'));
          const mDef = !mOff && own.find(n => new RegExp('(užpuolė reidu|užpuolė|atakavo) ' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' (šiandien|vakar)').test(txt));
          if (!mOff && !mDef) { seen.add(id); continue; }
          if (opened >= 25) break;
          // pelnui ataskaitų atskirai neatidarinėjam: naudojam jau atidarytas (plėšimų ataskaitos), kitoms – grobis iš sąrašo (krepšelio „x/talpa“), nuostolis nežinomas
          const rd = await repDoc(a, false);
          { const li = r.querySelector('[class*=iReport]'), lossRep = li && +((String(li.className).match(/iReport(\d)/) || [])[1] || 0) >= 2;
            if (!rd && mOff && lossRep && /oaz|oasis/i.test(txt)) continue; }      // oazės reidas su nuostoliais, dar neatidarytas – palaukiam (kitaip „Prarasta“ liktų 0 visam laikui)
          opened++;
          const g = rd && [...rd.querySelectorAll('th')].find(e => /^(Grobis|Bounty)$/i.test(e.textContent.trim()));
          const cIc = r.querySelector('[class*=carry]'), cM = cIc && (cIc.getAttribute('alt') || cIc.getAttribute('title') || '').match(/(\d+)\s*\/\s*(\d+)/);
          const loot = g ? [...g.closest('tr').querySelectorAll('.resourceWrapper .value')].slice(0, 4).reduce((s2, e) => s2 + nv(e), 0) : (cM ? +cM[1] : 0);
          const l = rd && [...rd.querySelectorAll('th')].find(e => /^(Prarasti resursai|Resources lost)$/i.test(e.textContent.trim()));
          const lv = l ? [...l.closest('tr').querySelectorAll('td')].map(td => nv(td)) : [0, 0];
          const kind = mDef ? 'gynyba' : /oaz|oasis/i.test(txt) ? 'oazės' : /Natars/i.test(txt) ? 'natarai' : 'kaimai';
          st.push({ id, ts, v: mOff || mDef, k: kind, loot: mDef ? -loot : loot, lost: mDef ? (lv[1] || 0) : (lv[0] || 0) });
          seen.add(id);
        }
        if (old) break;
      }
    } catch (e) { log('Pelno suvestinės klaida:', e && e.message); }
    jset('stats', st.filter(e => Date.now() - e.ts < 48 * 3600000).slice(-1500));
  }
  // v21.64: REIDŲ SUVESTINĖ – ką skriptas išmoko apie kiekvieną taikinį ir kiek jis iš tikrųjų atnešė (nuo v21.64 įdiegimo)
  function raidSumRows(v, now) {
    const raids = jget('raids', {}), farms = jget('farms', {});
    return Object.entries(raids).filter(([, r]) => (r.hN || 0) > 0).map(([k, r]) => {
      const [x, y] = k.split('|').map(Number), dist = v ? Math.hypot(x - v.x, y - v.y) : 0, pph = raidPph(r, dist), nH = (r.hist || []).length;
      const notes = [];
      if (nH < LEARN_N) notes.push(`mokosi ${nH}/${LEARN_N}`);
      if (r.cont) notes.push('plėšia ir kiti');
      if ((r.block || 0) > now) notes.push('sustabdyta iki ' + hhmm(r.block));
      return { k, name: (farms[k] || {}).name || '', dist, n: r.hN, loot: r.hG || 0, lost: r.hL || 0, net: (r.hG || 0) - (r.hL || 0), pph,
        vdef: (r.vds || []).length >= LEARN_N ? '≈' + r.vdef : r.vdef != null ? '~' + r.vdef + ' (1 reidas)' : BASE_VDEF + ' (spėjama)',
        rate: r.rate != null ? r.rate + '/val.' + ((r.rates || []).length >= LEARN_N ? '' : ' (' + (r.rates || []).length + ')') : '–', notes: notes.join(', ') };
    }).sort((a, b) => b.net - a.net);
  }
  // v21.73: KAIMŲ BŪSENA – kiekvieno kaimo paskutinė statybų būsena, sandėlis ir ką ketina statyti (kad matytųsi, KODĖL kaimas stovi)
  function showVillState() {
    const old = document.getElementById('abVs'); if (old) { old.remove(); return; }
    const vs = ownVillageList(), now = Date.now(), vsk = jget('villStock', {}) || {}, ago = ts => { if (!ts) return '–'; const m = Math.round((now - ts) / 60000); return m < 90 ? m + ' min' : (m / 60).toFixed(1) + ' val.'; };
    const f = n => Math.round(n).toLocaleString('lt-LT'), td = 'padding:3px 6px;border-top:1px solid #ddd;vertical-align:top';
    const rows = vs.map(v => {
      const dg = GM_getValue('bDiag@' + v.did, null) || {}, ls = GM_getValue('lastSt@' + v.did, null) || {}, st = vsk[v.did] || {}, bAt = GM_getValue('builtAt@' + v.did, 0) || 0;
      const stock = st.have && st.cw ? st.have.map((x, i) => f(x)).join(' / ') + ` (sand. ${f(st.cw)}/${f(st.cg)}, ${ago(st.ts)})` : '–';
      const nxt = [dg.f, dg.b].filter(Boolean).join(' ; ') || '–';
      return `<tr><td style="${td};font-weight:bold">${String(v.name).replace(/</g, '&lt;')}<br><span style="font-weight:normal;color:#666">${roleOf(v.did)}</span></td><td style="${td}">${dg.q != null ? 'statoma: ' + dg.q + ' (' + ago(dg.ts) + ')' : '–'}</td><td style="${td}">${stock}</td><td style="${td}">${nxt}${dg.wait ? '<br><span style="color:#a33">' + String(dg.wait).replace(/</g, '&lt;') + '</span>' : ''}${dg.done ? '<br><span style="color:#383">planas įvykdytas</span>' : ''}</td><td style="${td}">${bAt ? ago(bAt) : '–'}</td><td style="${td}">${ls.t ? String(ls.t).replace(/</g, '&lt;') + ' <span style="color:#888">(' + ago(ls.ts) + ')</span>' : '–'}</td></tr>`;
    }).join('');
    const box = document.createElement('div'); box.id = 'abVs';
    box.style.cssText = 'position:fixed;top:60px;left:50%;transform:translateX(-50%);z-index:100000;background:#fffaf0;color:#222;border:2px solid #357;border-radius:8px;padding:10px;max-height:80vh;overflow:auto;font:12px sans-serif;box-shadow:0 4px 20px rgba(0,0,0,.4);max-width:96vw';
    box.innerHTML = `<div style="display:flex;justify-content:space-between;margin-bottom:6px"><b>Kaimų būsena (statybos)</b><button id="abVsX" style="border:0;background:#357;color:#fff;border-radius:4px;padding:2px 8px;cursor:pointer">✕</button></div>`
      + `<table style="border-collapse:collapse"><tr style="font-weight:bold"><td style="${td}">Kaimas</td><td style="${td}">Eilė</td><td style="${td}">Sandėlyje (med./mol./gel./grūd.)</td><td style="${td}">Kitas planas / kodėl nestato</td><td style="${td}">Pask. statyba</td><td style="${td}">Paskutinė būsena</td></tr>${rows}</table>`
      + `<div style="color:#666;margin-top:6px">Duomenys atnaujinami, kai skriptas aplanko kaimą (nuo v21.73). Jei „Kitas planas“ tuščias, o eilė 0 ir sandėlyje daug – kaimas stovi dėl plano / apribojimų; jei sandėlyje mažai – dėl resursų.</div>`;
    document.body.appendChild(box);
    document.getElementById('abVsX').onclick = () => box.remove();
  }
  function showRaidSum() {
    const old = document.getElementById('abRs'); if (old) { old.remove(); return; }
    const rows = raidSumRows(villageXY(), Date.now()), f = n => Math.round(n).toLocaleString('lt-LT');
    const tot = rows.reduce((t, r) => ({ n: t.n + r.n, loot: t.loot + r.loot, lost: t.lost + r.lost }), { n: 0, loot: 0, lost: 0 });
    const td = 'padding:2px 6px;border-top:1px solid #ddd;text-align:right';
    const box = document.createElement('div'); box.id = 'abRs';
    box.style.cssText = 'position:fixed;top:60px;left:50%;transform:translateX(-50%);z-index:100000;background:#fffaf0;color:#222;border:2px solid #555;border-radius:8px;padding:10px;max-height:80vh;overflow:auto;font:12px sans-serif;box-shadow:0 4px 20px rgba(0,0,0,.4);max-width:95vw';
    box.innerHTML = `<div style="display:flex;justify-content:space-between;margin-bottom:6px"><b>Reidų suvestinė pagal taikinius (nuo v21.64 įdiegimo; atstumas – nuo šio kaimo)</b><button id="abRsX" style="border:0;background:#555;color:#fff;border-radius:4px;cursor:pointer">✕</button></div>`
      + (rows.length ? `<table style="border-collapse:collapse"><tr style="font-weight:bold"><td style="${td};text-align:left">Taikinys</td><td style="${td}">Atst.</td><td style="${td}">Reidų</td><td style="${td}">Grobis</td><td style="${td}">Nuostoliai</td><td style="${td}">Pelnas</td><td style="${td}">Pelnas / kario val.</td><td style="${td}">Gynyba</td><td style="${td}">Atsistatymas</td><td style="${td};text-align:left">Pastabos</td></tr>`
        + rows.map(r => `<tr><td style="${td};text-align:left">${String(r.name).replace(/</g, '&lt;')} (${r.k})</td><td style="${td}">${r.dist.toFixed(1)}</td><td style="${td}">${r.n}</td><td style="${td}">${f(r.loot)}</td><td style="${td}">${f(r.lost)}</td><td style="${td};color:${r.net < 0 ? '#b00' : '#060'}">${f(r.net)}</td><td style="${td}">${r.pph == null ? '–' : f(r.pph)}</td><td style="${td}">${r.vdef}</td><td style="${td}">${r.rate}</td><td style="${td};text-align:left">${r.notes}</td></tr>`).join('')
        + `<tr style="font-weight:bold"><td style="${td};text-align:left">IŠ VISO</td><td style="${td}"></td><td style="${td}">${tot.n}</td><td style="${td}">${f(tot.loot)}</td><td style="${td}">${f(tot.lost)}</td><td style="${td}">${f(tot.loot - tot.lost)}</td><td colspan="4" style="${td}"></td></tr></table>`
        + `<div style="color:#666;margin-top:6px">Sprendimai pagal medianą – nuo ${LEARN_N} reidų į taikinį; iki tol „mokosi“. „Pelnas / kario val.“ – iš paskutinių ${LEARN_KEEP} reidų; pagal jį rikiuojama, kam kariai siunčiami pirmiau.</div>` : 'Dar nėra perskaitytų reidų ataskaitų (kaupiama nuo šios versijos įdiegimo).');
    document.body.appendChild(box);
    document.getElementById('abRsX').onclick = () => box.remove();
  }
  function showStats() {
    const old = document.getElementById('abStats'); if (old) { old.remove(); return; }
    const now = Date.now(), st = jget('stats', []).filter(e => now - e.ts < 24 * 3600000);
    const groups = {};
    for (const e of st) { const k = e.v + '|' + e.k; const g = groups[k] = groups[k] || { v: e.v, k: e.k, n: 0, loot: 0, lost: 0 }; g.n++; g.loot += e.loot; g.lost += e.lost; }
    const rows = Object.values(groups).sort((a, b) => (a.v > b.v ? 1 : a.v < b.v ? -1 : 0) || (a.k > b.k ? 1 : -1));
    const tot = rows.reduce((t, g) => ({ n: t.n + g.n, loot: t.loot + g.loot, lost: t.lost + g.lost }), { n: 0, loot: 0, lost: 0 });
    const f = n => Math.round(n).toLocaleString('lt-LT');
    const box = document.createElement('div'); box.id = 'abStats';
    box.style.cssText = 'position:fixed;top:60px;left:50%;transform:translateX(-50%);z-index:100000;background:#fffaf0;color:#222;border:2px solid #357;border-radius:8px;padding:10px;max-height:80vh;overflow:auto;font:12px sans-serif;box-shadow:0 4px 20px rgba(0,0,0,.4);min-width:460px';
    box.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px"><b>Pelnas per 24 val.</b><button id="abStX" style="border:0;background:#357;color:#fff;border-radius:4px;padding:2px 8px;cursor:pointer">✕</button></div>
      <table style="border-collapse:collapse;width:100%"><tr style="background:#dde6f0"><th style="text-align:left;padding:3px">Kaimas</th><th>Kur</th><th>Kartų</th><th>Grobis</th><th>Prarasta</th><th>Pelnas</th></tr>
      ${rows.map(g => `<tr style="border-top:1px solid #dde"><td style="padding:3px">${g.v}</td><td>${g.k}</td><td style="text-align:right">${g.n}</td><td style="text-align:right">${f(g.loot)}</td><td style="text-align:right">${f(g.lost)}</td><td style="text-align:right;font-weight:bold;color:${g.loot - g.lost >= 0 ? '#270' : '#a22'}">${f(g.loot - g.lost)}</td></tr>`).join('')}
      <tr style="border-top:2px solid #357;font-weight:bold"><td style="padding:3px">Iš viso</td><td></td><td style="text-align:right">${tot.n}</td><td style="text-align:right">${f(tot.loot)}</td><td style="text-align:right">${f(tot.lost)}</td><td style="text-align:right;color:${tot.loot - tot.lost >= 0 ? '#270' : '#a22'}">${f(tot.loot - tot.lost)}</td></tr>
      <tr style="border-top:1px solid #dde"><td style="padding:3px">Herojaus kuprinės resursai</td><td>perkelta į sandėlį</td><td style="text-align:right">${bagLog24().length}</td><td style="text-align:right">${f(bagSum24())}</td><td></td><td style="text-align:right;color:#270">+${f(bagSum24())}</td></tr>
      <tr style="border-top:2px solid #357;font-weight:bold"><td style="padding:3px" colspan="5">Pelnas su kuprine</td><td style="text-align:right;color:${tot.loot - tot.lost + bagSum24() >= 0 ? '#270' : '#a22'}">${f(tot.loot - tot.lost + bagSum24())}</td></tr></table>
      <div style="color:#555;margin-top:6px">Grobis – iš sąrašo, „Prarasta“ – iš ataskaitų, kurias skriptas atidarė (plėšimai ir oazių reidai su nuostoliais – geltonas ženklelis); oazių reidai be nuostolių neatidaromi. „Prarasta“ – žuvusių karių kaina resursais. „gynyba“ – kai puolė tave: grobis su minusu (išnešta), prarasta – tavo žuvę kariai. Herojaus premija už gyvūnus (ir kiti kuprinėje atsiradę resursai) į lentelę nepatenka – jie skaičiuojami atskirai eilutėje „kuprinės resursai“: tiek, kiek skriptas per 24 val. perkėlė iš kuprinės į sandėlį (ranka perkelti neįskaičiuojami). Atnaujinama kas ~20 min.</div>`;
    document.body.appendChild(box);
    document.getElementById('abStX').onclick = () => box.remove();
  }
  // ATASKAITŲ ŽYMEKLIS (repSync): skriptas prisimena naujausios PERSKAITYTOS ataskaitos laiką ir kitą kartą skaito atgal TIK iki jo (kaip lastOasisLoot).
  // Anksčiau – visada tik 2 puslapiai (~20 naujausių): per kelių valandų tylą ar reidų seriją senesnės ataskaitos niekada nebūdavo perskaitytos.
  // Žymeklis stumiamas tik kai visi puslapiai atidaryti ir visos ataskaitos apdorotos (limitas / dar neatidaryta – kitą kartą tęsiam nuo to paties vietos).
  const REP_PAGES_MAX = 8, REP_PAGES_FIRST = 2;
  async function reportsChore() {
    if (Date.now() < (GM_getValue('repNext', 0) || 0)) return false;
    GM_setValue('repNext', Date.now() + rand(10, 20) * 60000);
    try {
      const sync0 = GM_getValue('repSync', 0) || 0;
      const rows = []; let newest = 0, complete = true, pages = 0;
      for (let pg = 1; pg <= REP_PAGES_MAX; pg++) {
        const d = navDoc('/report?page=' + pg, 25);                       // sąrašo puslapiai ATIDAROMI (ne fone); neatidarytas – eilėje, tęsiam kitą kartą
        if (!d) { complete = false; break; }
        const pr = [...d.querySelectorAll('table tbody tr')];
        pages = pg; if (!pr.length) break;
        rows.push(...pr);
        let oldest = Infinity;
        for (const tr of pr) { const t = reportTs(clean(tr.textContent).replace(/[−–]/g, '-')); if (t > 0) { oldest = Math.min(oldest, t); newest = Math.max(newest, t); } }
        const deeper = sync0 ? (oldest !== Infinity && oldest > sync0 - 10 * 60000) : pg < REP_PAGES_FIRST;   // gilyn – tik kol puslapis dar siekia naujesnes už žymeklį
        if (pg >= REP_PAGES_FIRST && !deeper) break;
      }
      let res = null;
      if (rows.length) res = await readRaidReports(rows);
      const pending = !res || res.capped || res.waiting;
      if (complete && newest && !pending) GM_setValue('repSync', newest);
      if (complete && !pending && pages > REP_PAGES_FIRST) log(`Ataskaitos: atsilikimas perskaitytas (${pages} psl.), žymeklis ${hhmm(newest)}`);
      if (pending || !complete) GM_setValue('repNext', Date.now() + rand(4, 8) * 60000);   // dar liko neperskaitytų / puslapis dar neatidarytas – greičiau
    } catch (e) { log('Ataskaitų klaida:', e && e.message); }
    return false;
  }

  // ---- Gynyba: išvesti EI ir žvalgus prieš atvykstant puolimui ----
  // Slėptuvės talpa vienai žaliavai (lygis 10 = 2000, patikrinta žaidime; formulė ~200·1,2915^(l−1))
  function otherVillage() {                                            // artimiausias kitas savo kaimas, kuris pats NEpuolamas (iš šoninio sąrašo; jei sąrašo nėra – iš žinomų kaimų koordinačių)
    const me = villageXY(); if (!me) return null;
    const now = Date.now(), inc = jget('incoming', {}) || {};
    const attacked = d => (inc[d] || 0) > now - 5 * 60000;
    let vs = [...document.querySelectorAll('#sidebarBoxVillageList .listEntry.village')].map(e => {
      const m = clean((e.querySelector('.coordinatesGrid, .coordinates') || {}).textContent || '').replace(/\u2212/g, '-').match(/(-?\d+)\s*\|\s*(-?\d+)/);
      return m ? { did: e.getAttribute('data-did'), x: +m[1], y: +m[2] } : null;
    }).filter(v => v && v.did !== DID);
    if (!vs.length) {                                                    // mobili išdėstymas / sąrašas nerodomas – iš skripto žinomų kaimų
      const dids = new Set([...Object.keys(jget('villStock', {}) || {}), ...Object.keys(jget('troopCnts', {}) || {}), ...Object.keys(jget('vLast', {}) || {})]);
      vs = [...dids].filter(d => d && d !== String(DID)).map(d => { const xy = GM_getValue('xy@' + d, null); return xy && xy.x != null ? { did: d, x: xy.x, y: xy.y } : null; }).filter(Boolean);
    }
    vs = vs.filter(v => !attacked(v.did));                               // puolamas kaimas resursų neapsaugotų
    return vs.sort((a, b) => Math.hypot(a.x - me.x, a.y - me.y) - Math.hypot(b.x - me.x, b.y - me.y))[0] || null;
  }
  function crannyCap() { const l = (vget('blv', {}) || {})[23] || 0; return l ? Math.round(200 * Math.pow(1.2915, l - 1)) : 0; }
  // Artėja puolimas: likus DUMP_AT_MIN min. – visi resursai virš slėptuvės → kariai (kaimo pagrindinis vienetas), likutis – NPC → kariai
  const dumpPassIdx = eta => { let k = -1; DUMP_PASSES.forEach((m, i) => { if (eta <= m) k = i; }); return k; };
  function dumpDue(did, t) {                                               // ar kaime `did` laukia neatliktas gelbėjimo ėjimas (puolimas laiku t)
    if (!DUMP) return false;
    const eta = (t - Date.now()) / 60000, k = dumpPassIdx(eta); if (k < 0 || eta < 1.5) return false;
    const ps = GM_getValue('dumpPass@' + did, null);
    return !(ps && Math.abs(ps.at - t) < 3 * 60000 && ps.n > k);
  }
  function dumpCheck() {
    if (!DUMP) return false;
    const eta = attackInMin();
    if (!isFinite(eta)) return false;
    { const pend = jget('dumpPending', null);                              // NPC jau įvykdytas, bet antras treniravimas nepasileido (pvz. pertraukė „einu ginti“) – tęsiam
      if (pend && pend.did === String(DID) && Date.now() - pend.ts < 6 * 60000 && eta > 1) { jset('dumpPending', null); jset('trainPlan', pend.plan); log('Gelbėjimas: po NPC tęsiu treniravimą (2 etapas)'); startChoreFast('train', pend.url); return true; } }
    const pIdx = dumpPassIdx(eta);                                        // v22.27: keli ėjimai (DUMP_PASSES)
    const wakeFor = i => { if (i < DUMP_PASSES.length && eta > DUMP_PASSES[i] && eta < 90) later(Math.max(15, (eta - DUMP_PASSES[i]) * 60 + rand(5, 20)), () => (navTo('/dorf1.php'))); };
    if (pIdx < 0) { wakeFor(0); return false; }
    if (eta < 1.5) return false;
    const at = GM_getValue('attackAt@' + DID, 0) || (Date.now() + eta * 60000);
    const ps = vget('dumpPass', null);
    if (ps && Math.abs(ps.at - at) < 3 * 60000 && ps.n > pIdx) { wakeFor(ps.n); return false; }   // šis ėjimas šiam puolimui jau padarytas
    vset('dumpPass', { at, n: pIdx + 1 }); wakeFor(pIdx + 1);
    const st = stockInfo(), hide = crannyCap();
    const over = st.have.reduce((a, h) => a + Math.max(0, h - hide), 0);
    if (over < DUMP_MIN_OVER) { log(`Puolimas po ${eta.toFixed(1)} min. (${pIdx + 1}/${DUMP_PASSES.length} ėjimas): virš slėptuvės tik ${over} – gelbėti nereikia`); return false; }
    log(`PUOLIMAS po ${eta.toFixed(1)} min.: gelbėjimo ${pIdx + 1}/${DUMP_PASSES.length} ėjimas – virš slėptuvės ~${over}`);
    const done = resDone(), lv = vget('blv', {}) || {};
    const barracks = (lv[19] || 0) >= 1;
    // HAMMER: legionieriai (Kareivinės) + NPC auksas likučiui (viskas, kas lieka virš slėptuvės, paverčiama kariais) – plėšikui nieko nepalikti;
    // kiti kaimai: kariai (jei yra pastatas), likutis – į artimiausią kitą kaimą; kaimas be karių pastato – viskas virš slėptuvės į kitą kaimą
    let plan = null;
    if (ROLE === 'HAMMER' && barracks) plan = { unit: 't1', label: 'legionierių', dump: true, stage: 1, npcFirst: DUMP_NPC };   // v22.29: be NPC – likutis siunčiamas į kitą kaimą
    else if (MILITARY_ROLES.includes(ROLE)) {
      const ei = done.imperatoris && (lv[20] || 0) >= 1;
      plan = ei ? { unit: 't5', label: 'Imperatoriaus raitelių', dump: true, stage: 1 } : { unit: 't1', label: 'legionierių', dump: true, stage: 1 };
    } else if (barracks) plan = { unit: 't1', label: 'legionierių', dump: true, stage: 1 };
    if (plan) {
      jset('trainPlan', plan);
      log(`PUOLIMAS po ${eta.toFixed(1)} min.: gelbėju ~${over} resursų – treniruoju ${plan.unit === 't5' ? 'EI' : 'legionierius'}${plan.npcFirst ? ' (likutis – per NPC auksą į karius)' : ''}`);
      startChoreFast('train', plan.unit === 't5' ? '/build.php?gid=20' : '/build.php?gid=19');
      return true;
    }
    const ov = otherVillage();
    if (!ov || mktNoSend()) { log(`PUOLIMAS po ${eta.toFixed(1)} min.: virš slėptuvės ~${over}, bet ${!ov ? 'kito kaimo nėra / jis irgi puolamas' : 'turgavietė išjungta mygtuku'} – nieko nedarau`); return false; }
    jset('supplyPlan', { did: ov.did, x: ov.x, y: ov.y, send: st.have.slice(0, 3).map(h => Math.max(0, Math.floor(h - hide))), crop: Math.max(0, Math.floor(st.have[3] - hide)), dump: true });
    log(`PUOLIMAS po ${eta.toFixed(1)} min.: gelbėju ~${over} resursų – siunčiu į ${ov.x}|${ov.y}`);
    startChoreFast('supply', '/build.php?gid=17&t=5');
    return true;
  }
  // Ginamo kaimo pirmenybė, kai puolami keli kaimai: HAMMER (didžiausia vertė) > pirmas kaimas > resursiniai kaimai (mažiausiai reikalingi); tarp vienodų – didesnis gyventojų skaičius
  const defPrio = (did, pops) => ({ HAMMER: 3, RESOURCE_START: 2, RESOURCE: 1 }[roleOf(String(did))] || 1) * 1e7 + ((pops || {})[did] || 0);
  const DEF_UNITS = ['t1', 't2'];   // romėnų gynėjai: legionieriai, pretorionai – puolimo metu niekada neišvedami; kiti kaimai juos siunčia į puolamą
  const DEF_SPEED = { t1: 6, t2: 5 };
  // v22.36: herojaus daiktai, kurie keičia greitį (skaitoma herojaus puslapyje): own – vėliavėlė (% tarp savo kaimų, herojui IR kartu einantiems kariams),
  //         army – batai (% po 20 laukelių), horse – raito herojaus greitis (lauk./val.). Nežinant – laikom, kad daiktų nėra (herojus pėsčias, 7)
  const heroGear = () => { const g = jget('heroGear', {}) || {}; return Date.now() - (g.ts || 0) < 7 * 86400000 ? g : {}; };
  const heroBaseSpeed = () => { const g = heroGear(); return g.horse > 0 ? g.horse : 7; };
  // kelionės trukmė (s): d laukelių, base – lėčiausio grupės nario greitis (lauk./val., be serverio daugiklio); o.hero – herojus grupėje, o.own – į savo kaimą
  function travelSec(d, base, o = {}) {
    const g = o.hero ? heroGear() : {}, own = o.hero && o.own ? (g.own || 0) : 0, army = o.hero ? (g.army || 0) : 0;
    const v = base * TROOP_SPEED;
    if (d <= 20 || !army) return d / (v * (1 + own / 100)) * 3600;
    return (20 / (v * (1 + own / 100)) + (d - 20) / (v * (1 + (own + army) / 100))) * 3600;   // batai – tik po 20 laukelių (sudedam su vėliavėle – atsargiau)
  }
  function heroHomeFromApi(j) {                                          // v22.52: herojaus namų kaimas ir dabartinis gamybos tipas – iš žaidimo API
    const hv = (j && j.heroState && j.heroState.homeVillage) || (j && j.hero && j.hero.homeVillage);   // v22.62: žaidimas namų kaimą pateikia „heroState“ (ne „hero“)
    if (hv && hv.id) { const id = String(hv.id); if (GM_getValue('heroHomeDid', '') !== id) log('Herojaus namų kaimas (API):', hv.name || id); GM_setValue('heroHomeDid', id); GM_setValue('heroHomeApiTs', Date.now()); }
    const pt = j && j.hero && j.hero.productionType;
    return { home: hv && hv.id ? String(hv.id) : null, name: hv && hv.name, prod: pt === undefined ? null : +pt };
  }
  function heroGearRead() {
    if (Date.now() - ((jget('heroGear', {}) || {}).ts || 0) < 20 * 60000) return;
    gameFetch('/api/v1/hero/v2/screen/attributes', 'GET').then(r => r.ok ? r.json() : null).then(j => {
      try { heroHomeFromApi(j); } catch (e) {}
      const eq = j && j.hero && j.hero.equipment; if (!eq) return;
      const g = { own: 0, army: 0, horse: 0, ret: 0, ts: Date.now() };
      for (const it of Object.values(eq)) for (const a of ((it && it.attributes) || [])) {
        if (a.effectType === 'MORE_SPEED_BETWEEN_OWN_VILLAGES') g.own += +a.value || 0;
        else if (a.effectType === 'MORE_ARMY_SPEED') g.army += +a.value || 0;
        else if (a.effectType === 'MORE_MOUNTED_HERO_SPEED') g.horse = Math.max(g.horse, +a.value || 0);
        else if (a.effectType === 'MORE_RETURN_SPEED') g.ret += +a.value || 0;
      }
      const old = jget('heroGear', {}) || {};
      if (old.own !== g.own || old.army !== g.army || old.horse !== g.horse) log(`Herojaus daiktai: vėliavėlė +${g.own}% (tarp savo kaimų), batai +${g.army}% (po 20 lauk.), žirgas ${g.horse || 'nėra'} → herojaus greitis ${g.horse || 7} lauk./val.`);
      jset('heroGear', g);
    }).catch(() => {});
  }
  // Visi savi kariai namie (u1–u10 + herojus) iš dorf1 „Karinės pajėgos“; narvų gyvūnai (u31–u40) – ne
  function homeAll() {
    const out = {};
    for (const tr of document.querySelectorAll('#troops tr')) {
      const img = tr.querySelector('img.unit'); if (!img) continue;
      const m = String(img.className).match(/\bu(\d{1,2}|hero)\b/); if (!m) continue;
      const n = parseInt(clean((tr.querySelector('.num') || {}).textContent || '').replace(/\D/g, ''), 10) || 0;
      if (!n) continue;
      if (m[1] === 'hero') { /* herojus – NIEKADA neišvedamas (gina kaimą; slėpimą valdo žaidimo nustatymas) */ } else if (+m[1] >= 1 && +m[1] <= 9) out['t' + m[1]] = n;   // v22.25: senatoriai irgi išvedami (gindami tik žūtų); kolonistai (t10) – lieka
    }
    return out;
  }
  async function dodgeCheck() {
    if (!DODGE) return false;
    const eta = attackInMin() * 60;
    if (!isFinite(eta)) return false;
    if (eta > DODGE_SEC + 60 && eta < 25 * 60) {                        // grįžti į dorf1 laiku
      later(Math.max(10, eta - DODGE_SEC - 20), () => (navTo('/dorf1.php')));
      return false;
    }
    if (eta > DODGE_SEC + 60 || eta < 15) return false;
    const troops = homeAll();
    for (const u of DEF_UNITS) delete troops[u];                      // gynėjai (legionieriai, pretorionai) LIEKA ginti
    // v22.25: žvalgai NEBELIEKA – lieka TIK gynėjai (legionieriai, pretorionai) ir herojus; visa kita (imperionai, EI, EC, žvalgai, taranai, katapultos, senatoriai) išvedama
    if (!Object.keys(troops).length) return false;
    const at = GM_getValue('attackAt@' + DID, 0) || (Date.now() + eta * 1000);
    if (Math.abs((GM_getValue('dodgeAt@' + DID, 0) || 0) - at) < 2 * 60000) return false;   // šiam puolimui jau išvesta
    const empty = jget('emptyOases', []);
    const v = vget('xy', null) || villageXY();
    // grupė juda lėčiausio vieneto greičiu; kelias pirmyn-atgal turi būti ilgesnis už likusį laiką + 90 s, kitaip grįš prieš puolimą
    const SPD = { t3: 7, t4: 16, t5: 14, t6: 10, t7: 4, t8: 3, t9: 4 };
    const slow = Math.min(...Object.keys(troops).map(u => SPD[u] || 6)) * TROOP_SPEED;     // laukeliai/val.
    const minD = (eta + 90) * slow / 2 / 3600;
    // Oazė TIKRINAMA dabar (sąrašas sensta – gyvūnai atsiranda!): tik laisva ir be NĖ VIENO gyvūno
    let tgt = null;
    // žemėlapio čia neatidarinėjam: naudojam sąrašą, paruoštą ankstesnių apsilankymų žemėlapyje (tik šviežios – ne senesnės kaip DODGE_OASIS_FRESH_MIN)
    const cands = v ? empty.filter(o => o.ts && Date.now() - o.ts < DODGE_OASIS_FRESH_MIN * 60000).map(o => ({ ...o, d: Math.hypot(o.x - v.x, o.y - v.y) })).filter(o => o.d >= minD).sort((a, b) => a.d - b.d).slice(0, 6) : [];
    if (cands.length) tgt = cands[0];
    const at0 = at;
    if (!tgt) {
      // Saugiausia: PASTIPRINIMAS į kitą savo kaimą (jokios kovos). Kariai liks ten – atsiimsi Susibūrimo vietoje
      const own = ownVillageList().filter(o => o.did !== String(DID) && o.x !== null && !(((jget('incoming', {}) || {})[o.did] || 0) > Date.now() - 5 * 60000));
      const me = v || villageXY();
      const ov = me && own.sort((a, b) => Math.hypot(a.x - me.x, a.y - me.y) - Math.hypot(b.x - me.x, b.y - me.y))[0];
      if (!ov) { log('Išvedimas: nėra nei tuščios oazės, nei saugaus savo kaimo'); setStatus('PUOLIMAS: nėra kur saugiai išvesti karių!'); return false; }
      GM_setValue('dodgeAt@' + DID, at0); GM_setValue('dodgeTs', Date.now());
      // v22.32: išvesti pastiprinimu kariai po puolimo PARSIIMAMI namo automatiškai (anksčiau likdavo kitame kaime visam laikui) – ta pati grandinė kaip gynėjų grąžinimas
      { const hs = jget('helpSent', []).filter(e => Date.now() - e.aT < 24 * 3600000); hs.push({ a: ov.did, aT: at0, b: String(DID), dodge: 1 }); jset('helpSent', hs); }
      jset('raidTarget', { x: ov.x, y: ov.y, troops, name: 'išvedimas (pastiprinimas)', player: ov.name, reinf: true });
      log('PUOLIMAS: tuščios oazės nėra – puolimo karius siunčiu pastiprinimu į savo kaimą', ov.name, troops);
      startChoreFast('raidSend', `/build.php?gid=16&tt=2&x=${ov.x}&y=${ov.y}`);
      return true;
    }
    if (!tgt) { log('Išvedimas: nežinau tuščios oazės'); setStatus('PUOLIMAS: nežinau tuščios oazės kariams išvesti!'); return false; }
    GM_setValue('dodgeAt@' + DID, at0); GM_setValue('dodgeTs', Date.now());
    jset('raidTarget', { x: tgt.x, y: tgt.y, troops, name: 'išvedimas', player: 'tuščia oazė (patikrinta)' });
    log('PUOLIMAS po', Math.round(eta), 's – išvedu puolimo karius (gynėjai ir herojus lieka) į neseniai žemėlapyje patikrintą tuščią oazę', tgt, troops);
    startChoreFast('raidSend', `/build.php?gid=16&tt=2&x=${tgt.x}&y=${tgt.y}`);
    return true;
  }
  // ---- Artėjantys puolimai: žaidimo duomenų fone NEBEskaitom. Puolimo laiką matom tik atidarę kaimo dorf1 („Atvykstantys kariai“),
  //      išsaugom ('incoming': { did: atvykimo laikas ms }) ir naudojam, kol aplankysim kitą kaimą ----
  // Jei kitame kaime (ne šiame) artimiausias puolimas po ≤ 25 min. ir ten dar neišvesta – pereinam į tą kaimą (išvedimas/gelbėjimas veikia aktyviame kaime)
  // Savų kaimų gyventojų skaičius (žemėlapio langelio duomenys), atnaujinama kas ~valandą: { did: pop }
  async function villPops() { const c = jget('villPop', null); return c ? c.p : {}; }   // atnaujinama tik žemėlapyje (refreshPops)
  // Šio kaimo kariai kitur (pastiprinimas) – iš Susibūrimo vietos „Apžvalga“ (tt=1): lentelės su nuoroda „atsiimti“
  const UNIT_SPEED_R = { t1: 6, t2: 5, t3: 7, t4: 16, t5: 14, t6: 10, t7: 4, t8: 3, t9: 4, t10: 5, t11: 7 };
  async function recallCheck(attackAt) {
    const RP = '/build.php?gid=16&tt=1';
    let d = navDoc(RP, 4, false);
    if (!d) {                                                              // artėja puolimas – atidaryti susibūrimo vietą (ne dažniau kaip kas 8 min.)
      if (Date.now() - (vget('recallVisit', 0) || 0) < 8 * 60000) return false;
      vset('recallVisit', Date.now()); navGo(RP); return true;
    }
    const me = villageXY(), vs = ownVillageList(), now = Date.now(), done = jget('recallDone', {});
    for (const t of d.querySelectorAll('table.troop_details')) {
      const a = [...t.querySelectorAll('a')].find(x => /atsiimti|withdraw/i.test(x.textContent));
      if (!a) continue;
      const txt = clean(t.textContent).replace(/\s+/g, ' ');
      let where = vs.find(v => v.did !== String(DID) && v.name && new RegExp('(Pastiprinimas|Reinforcement)[^:]*:\\s*' + v.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(txt));
      // KITO ŽAIDĖJO kaimas (ar bet koks ne mūsų): vieta imama iš lentelės antraštės nuorodų (karte.php?d=<langelio nr.>), koordinatės – iš langelio numerio
      if (!where) {
        const a0 = t.querySelector('thead a[href*="d="]'), own = a0 ? String((a0.getAttribute('href').match(/[?&]d=(\d+)/) || [])[1] || '') : '';   // 1-oji nuoroda – mūsų kaimas
        const hl = [...t.querySelectorAll('thead a[href*="d="]')].map(x => ({ d: (x.getAttribute('href').match(/[?&]d=(\d+)/) || [])[1], name: clean(x.textContent).trim() })).filter(x => x.d && x.d !== own);
        if (hl.length && /pastiprin|reinforc/i.test(txt)) { const l = hl[hl.length - 1], xy = dToXY(+l.d); where = { did: null, name: l.name.replace(/^(Pastiprinimas|Reinforcement)[^:]*:\s*/i, '') || ('(' + xy.x + '|' + xy.y + ')'), x: xy.x, y: xy.y, foreign: true }; }
        else log('Atsiėmimas: nežinau, kur stovi kariai | diagnostika:', String((t.querySelector('thead') || {}).textContent || '').replace(/\s+/g, ' ').slice(0, 140), '| nuorodų:', hl.length);
      }
      const cnt = [...t.querySelectorAll('tbody.units tr td.unit, td.unit')].map(td => parseInt(clean(td.textContent).replace(/\D/g, ''), 10) || 0);
      const units = cnt.map((n, i) => n > 0 ? 't' + (i + 1) : null).filter(Boolean).filter(u => DEF_UNITS.includes(u));   // v22.25: atsiimami TIK gynėjai – žvalgai, EI ir kt. puolimo kariai negina, lieka ten
      if (!units.length) continue;
      const key = String(DID) + ':' + Math.round(attackAt / 60000) + ':' + (where ? where.did : txt.slice(0, 30));
      if (done[key]) continue;
      done[key] = now; jset('recallDone', Object.fromEntries(Object.entries(done).slice(-30)));
      if (!where) continue;                                                // (priežastis jau įrašyta aukščiau)
      if (!me || where.x === null) { log('Atsiėmimas: nežinau savo kaimo koordinačių –', txt.slice(0, 80)); continue; }
      const dist = Math.hypot(where.x - me.x, where.y - me.y), slow = Math.min(...units.map(u => UNIT_SPEED_R[u] || 5)) * TROOP_SPEED;
      const back = dist / slow * 3600000;
      if (now + back + 60000 > attackAt) { log(`Atsiėmimas: kariai iš „${where.name}“ nespės grįžti (${Math.round(back / 60000)} min., puolimas po ${Math.round((attackAt - now) / 60000)} min.)`); continue; }
      if ((((jget('incoming', {}) || {})[where.did]) || 0) > now - 5 * 60000) {
        const pops = await villPops();
        if (defPrio(where.did, pops) >= defPrio(DID, pops)) { log(`Atsiėmimas: „${where.name}“ irgi puolamas ir didesnis – kariai lieka ten`); continue; }
      }
      log(`PUOLIMAS po ${Math.round((attackAt - now) / 60000)} min.: atsiimu savo karius iš „${where.name}“ (${units.join(', ')}, grįš per ${Math.round(back / 60000)} min.)`);
      setStatus(`atsiimu karius iš „${where.name}“`);
      jset('recallUnits', units);
      GM_setValue('chore', 'recall'); GM_setValue('choreTs', Date.now()); GM_setValue('navTs', Date.now());
      navTo(a.getAttribute('href'));
      return true;
    }
    return false;
  }
  // „Atsiimti“ puslapis: visi kariai (laukeliai užpildomi „/ N“ skaičiumi, jei tušti), tada patvirtinimas
  async function onRecall() {
    if (chorePending('recallConfirm')) {
      GM_setValue('chore', ''); await sleep(rand(1500, 3000));
      const btn = [...document.querySelectorAll('button')].find(b => b.offsetParent && !b.disabled && /^\s*(confirm|patvirtinti|atsiimti|withdraw)\s*$/i.test(b.textContent));
      if (btn) { hClick(btn); log('Atsiėmimas patvirtintas'); await sleep(rand(1500, 2500)); }
      else log('Atsiėmimas: patvirtinimo mygtuko nėra (gal jau išsiųsta)');
      return finishChore();
    }
    GM_setValue('chore', ''); await sleep(rand(2000, 3500));
    let put = 0;
    const only = jget('recallUnits', null); jset('recallUnits', null);       // v22.25: kai puolama – tik gynėjai (t1, t2)
    for (const inp of document.querySelectorAll('input[name^="troop["], input[name^="t"]')) {
      if (inp.type === 'hidden' || inp.disabled) continue;
      if (only) {
        const um = String(inp.name || '').match(/t(\d{1,2})\]?$/);
        if (!um || !only.includes('t' + um[1])) { if (inp.value && inp.value !== '0') setInput(inp, ''); continue; }
      }
      const cur = parseInt(inp.value, 10) || 0;
      const mx = parseInt(clean((inp.closest('td') || inp.parentElement).textContent).replace(/[^\d]/g, ''), 10) || +inp.getAttribute('max') || 0;
      if (!cur && mx) { setInput(inp, String(mx)); await sleep(rand(200, 500)); }
      if (cur || mx) put++;
    }
    const ok = [...document.querySelectorAll('form button[type=submit], form button[name=ok], button')].find(b => b.offsetParent && !b.disabled && /green|ok|submit/i.test(b.className + ' ' + b.name + ' ' + b.type) && /atsiimti|siųsti|withdraw|send|ok/i.test(b.textContent + ' ' + (b.value || '')));
    if (!put || !ok) { log('Atsiėmimas: forma neatpažinta (kariai', put, ', mygtukas', !!ok, ') – atsiimk ranka!'); setStatus('ATSIIMK KARIUS RANKA – forma neatpažinta'); return finishChore(); }
    GM_setValue('chore', 'recallConfirm'); GM_setValue('choreTs', Date.now()); GM_setValue('navTs', Date.now());
    hClick(ok);
    await sleep(4000);
    if (chorePending('recallConfirm')) return onRecall();                   // patvirtinimas tame pačiame puslapyje (be perkrovimo)
  }
  // Puolimas praėjo – į kitą kaimą pastiprinimui išsiųsti gynėjai (ir herojus) atsiimami namo, jei ten naujo puolimo neartėja (≤ 60 min.)
  async function returnHelpCheck() {
    const now = Date.now(), hs = jget('helpSent', []);
    const due = hs.filter(e => e.b === String(DID) && !e.back && now > e.aT + 3 * 60000 && now - e.aT < 24 * 3600000);
    if (!due.length) return false;
    const inc = jget('incoming', {}) || {}, vs = ownVillageList();
    let d = null;
    for (const e of due) {
      if ((inc[e.a] || 0) > now - 5 * 60000 && inc[e.a] - now < 60 * 60000) continue;          // ten artėja kitas puolimas – kariai lieka
      if (e.dodge && (inc[String(DID)] || 0) > now - 5 * 60000 && inc[String(DID)] - now < 30 * 60000) continue;   // v22.32: į namus artėja KITAS puolimas (≤30 min.) – išvesti kariai dar palaukia ten
      const A = vs.find(v => v.did === e.a); if (!A) { e.back = now; continue; }
      if (!d) {
        d = navDoc('/build.php?gid=16&tt=1', 5, false);
        if (!d) { if (Date.now() - (vget('helpVisit', 0) || 0) < 8 * 60000) return false; vset('helpVisit', Date.now()); navGo('/build.php?gid=16&tt=1'); return true; }
      }
      const rx = new RegExp('(Pastiprinimas|Reinforcement)[^:]*:\\s*' + A.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i');
      const t = [...d.querySelectorAll('table.troop_details')].find(tb => rx.test(clean(tb.textContent).replace(/\s+/g, ' ')) && [...tb.querySelectorAll('a')].some(x => /atsiimti|withdraw/i.test(x.textContent)));
      e.back = now; jset('helpSent', hs);
      if (!t) { log(`Pastiprinimas „${A.name}“: mūsų karių ten nebėra (žuvo ar jau grįžo)`); continue; }
      const a = [...t.querySelectorAll('a')].find(x => /atsiimti|withdraw/i.test(x.textContent));
      log(e.dodge ? `Puolimas praėjo – parsiimu išvestus karius iš „${A.name}“ namo` : `Puolimas į „${A.name}“ praėjo – atsiimu savo gynėjus namo`);
      setStatus(`atsiimu pastiprinimą iš „${A.name}“`);
      jset('recallUnits', null);                                           // puolimas praėjo – atsiimami visi
      GM_setValue('chore', 'recall'); GM_setValue('choreTs', Date.now()); GM_setValue('navTs', Date.now());
      navTo(a.getAttribute('href'));
      return true;
    }
    jset('helpSent', hs);
    return false;
  }
  // Kaimų sąrašo (kairėje) raudonas „artėja kariai“ ženklas matomas KIEKVIENAME puslapyje (jį žmogus ir mato akimis) – jokių papildomų užklausų.
  // Pamačius jį prie kaimo, kurio puolimo laiko nežinom: pažymim „laikas nežinomas“ ir nueinam į to kaimo dorf1 perskaityti tikro laiko („Atvykstantys kariai“).
  // Ženklas paslėptas (visibility:hidden), kol nieko neartėja – patikrinta gyvai; kaip atrodo ATĖJUS puolimui – dar nematyta, todėl pirmą kartą įrašoma diagnostika
  function indicatorScan() {
    if (!DODGE && !DUMP) return false;
    if (inPause()) return false;
    let flagged = false;
    try {
      const now = Date.now(), inc = jget('incoming', {}) || {}, ex = jget('incomingExact', {}) || {}, fl = jget('incFlag', {}) || {};
      for (const e of document.querySelectorAll('#sidebarBoxVillageList .listEntry.village')) {
        const did = e.getAttribute('data-did'), svg = e.querySelector('.incomingTroops svg.attack, .incomingTroops .attack');
        if (!did || !svg) continue;
        const cs = getComputedStyle(svg);
        if (cs.visibility === 'hidden' || cs.display === 'none' || +cs.opacity === 0) continue;
        if ((inc[did] || 0) > now - 5 * 60000) continue;                   // jau žinom
        if (now - (fl[did] || 0) < 10 * 60000) continue;                   // neseniai tikrinta (signalas gali būti klaidingas) – nesukti ciklo
        fl[did] = now; inc[did] = now + 30 * 60000; ex[did] = false; flagged = true;
        const nm = clean((e.querySelector('.name') || {}).textContent || '').trim();
        log(`Kaimų sąraše pažymėtas artėjantis puolimas: „${nm}“ (${did}) – einu pasižiūrėti tikro laiko`, '| diagnostika:', String((e.querySelector('.incomingTroops') || {}).outerHTML || '').replace(/\s+/g, ' ').slice(0, 260));
      }
      if (flagged) { jset('incFlag', fl); jset('incoming', inc); jset('incomingExact', ex); }
    } catch (e) {}
    return flagged;
  }
  async function attackGoto() {
    if (!DODGE && !DUMP) return false;
    const inc = jget('incoming', {}) || {};
    const now = Date.now();
    if (document.querySelector('#movements') || document.getElementById('l1')) {   // dorf1 įkelta: nėra bloko = atvykstančių karių nėra                          // šiame kaime tikslų laiką matom dorf1 „Atvykstantys kariai“
      const am = document.querySelector('#movements') ? attackInMin() : Infinity, ex = jget('incomingExact', {});   // bloko nėra – atvykstančių karių nėra
      if (isFinite(am)) { if (!inc[DID] || inc[DID] < now) log(`ARTĖJA PUOLIMAS į šį kaimą (${DID}): po ${Math.round(am)} min.`); inc[DID] = now + am * 60000; ex[DID] = true; } else if (inc[DID] || ex[DID]) { delete inc[DID]; delete ex[DID]; }
      jset('incoming', inc); jset('incomingExact', ex);
    }
    const exactT = jget('incomingExact', {}), vs = ownVillageList();
    const all = Object.entries(inc).filter(([d, t]) => t - now > 20000).sort((a, b) => a[1] - b[1]);
    if (!all.length) return false;
    // 1) Kito kaimo puolimo laikas nežinomas (patarime jo nėra) – nueinam į tą kaimą vieną kartą pasižiūrėti
    const unk = all.find(([d]) => d !== String(DID) && !exactT[d]);
    if (unk) { log(`Puolimas į kaimą ${unk[0]} – laikas nežinomas, einu pasižiūrėti`); GM_setValue('navTs', Date.now()); navTo('/dorf1.php?newdid=' + unk[0]); return true; }
    // 1b) ŠIS kaimas puolamas, o jo kariai stovi pastiprinimu kitame savo kaime – atsiimti, jei spės grįžti iki puolimo
    if (exactT[DID] && inc[DID] && inc[DID] - now > 60000) { const rc = await recallCheck(inc[DID]); if (rc) return true; }
    // 2) Gynėjų (ir herojaus) pastiprinimas iš KITŲ savų kaimų – VISADA. Jei puolami keli kaimai – ginamas DIDŽIAUSIAS (gyventojų skaičius),
    //    kiti (ir puolami mažesni) siunčia savo gynėjus į jį; tik tie, kurie spės atvykti
    const attacked = all.filter(([d, t]) => exactT[d] && t - now < 3 * 3600000);
    const pops = attacked.length > 1 ? await villPops() : {};
    const prioList = attacked.slice().sort((a, b) => (defPrio(b[0], pops) - defPrio(a[0], pops)) || (a[1] - b[1])).slice(0, 1);   // ginamas svarbiausias: HAMMER, tada pirmas kaimas, tada resursiniai
    for (const [aDid, aT] of prioList) {
      const A = vs.find(v => v.did === aDid); if (!A || A.x === null) continue;
      const hk = aDid + ':' + Math.round(aT / 60000), help = jget('defHelp', {});
      for (const B of vs) {
        if (B.did === aDid || B.x === null || (help[hk] || []).includes(B.did)) continue;
        const cnt = ((jget('troopCnts', {})[B.did] || {}).c) || {};
        const d = Math.hypot(B.x - A.x, B.y - A.y), left = (aT - now) / 1000 - 60;
        let units = DEF_UNITS.filter(u => (cnt[u] || 0) > 0 && travelSec(d, DEF_SPEED[u]) < left);
        const bAtt = (inc[B.did] || 0) > now - 5 * 60000, keepOwn = bAtt && defPrio(B.did, pops) >= defPrio(aDid, pops);
        if (keepOwn) units = [];   // pats puolamas ir ne mažiau svarbus – savų neatiduoda (mažiau svarbūs atiduoda svarbiausiam)
        // v22.36: herojus su vėliavėle (+% tarp savo kaimų) pagreitina IR kartu einančius gynėjus – tie, kurie vieni nespėtų, su herojumi gali spėti
        if (hc().defHelp && !keepOwn && GM_getValue('heroHomeDid', '') === B.did && travelSec(d, heroBaseSpeed(), { hero: 1, own: 1 }) < left) {
          const withH = DEF_UNITS.filter(u => (cnt[u] || 0) > 0 && travelSec(d, Math.min(DEF_SPEED[u], heroBaseSpeed()), { hero: 1, own: 1 }) < left);
          const extra = withH.filter(u => !units.includes(u));
          if (extra.length) log(`Gynėjai ${extra.join(', ')} iš „${B.name}“ vieni nespėtų į „${A.name}“, bet su herojumi (vėliavėlė +${heroGear().own || 0}%) spės – siunčiu kartu`);
          units = [...new Set([...units, ...withH]), 't11'];
        }
        help[hk] = [...(help[hk] || []), B.did]; jset('defHelp', Object.fromEntries(Object.entries(help).slice(-20)));
        if (!units.length) { if (DEF_UNITS.some(u => (cnt[u] || 0) > 0) && !bAtt) log(`Gynėjai iš „${B.name}“ nespės į „${A.name}“ (${d.toFixed(1)} lauk., liko ${Math.round(left / 60)} min.)`); continue; }
        jset('raidTarget', { x: A.x, y: A.y, troops: Object.fromEntries(units.map(u => [u, 'max'])), name: 'gynėjų pastiprinimas', player: A.name, reinf: true });
        log(`PUOLIMAS į „${A.name}“ po ${Math.round((aT - now) / 60000)} min.: siunčiu ${units.join(', ')} iš „${B.name}“`);
        { const hs = jget('helpSent', []).filter(e => now - e.aT < 24 * 3600000); hs.push({ a: aDid, aT, b: B.did }); jset('helpSent', hs); }
        setStatus(`gynėjai iš „${B.name}“ → „${A.name}“`);
        GM_setValue('chore', 'raidSend'); GM_setValue('choreTs', Date.now()); GM_setValue('navTs', Date.now());
        navTo(`/build.php?gid=16&tt=2&x=${A.x}&y=${A.y}&newdid=${B.did}`);
        return true;
      }
    }
    // 3) Artimiausias puolimas ≤ 25 min. kitame kaime (ten dar neišvesta) – pereinam ten (išvedimas, resursų gelbėjimas)
    const soon = all.find(([d, t]) => t - now < 25 * 60000 && (Math.abs((GM_getValue('dodgeAt@' + d, 0) || 0) - t) > 2 * 60000 || dumpDue(d, t)));   // v22.27: ir neatliktas gelbėjimo ėjimas
    if (!soon || soon[0] === String(DID)) return false;
    log(`Į kaimą ${soon[0]} po ${Math.round((soon[1] - now) / 60000)} min. atvyks puolimas – einu ten`);
    setStatus(`PUOLIMAS į ${soon[0]} – pereinu`);
    GM_setValue('navTs', Date.now());
    navTo('/dorf1.php?newdid=' + soon[0]);
    return true;
  }
  // Nakties pauzė: fono užklausų nėra. Kartais (kaip pabudęs žmogus) atidaromas kito kaimo dorf1 – ten matosi „Atvykstantys kariai“
  const NIGHT_GLANCE = false;             // true – naktį kas PAUSE_GLANCE min. žvilgtelėti į kaimus; false (dabar) – naktį NIEKO nedaroma, miegama iki atsikėlimo / ryto
  const PAUSE_GLANCE = [20, 35];          // kas kiek min. naktį žvilgtelti į kitą kaimą (tik jei NIGHT_GLANCE)
  // NAKTIES STEBĖJIMAS: puslapis lieka atidarytas, skriptas NIEKO nespaudžia, nekrauna ir neprašo serverio – tik kas ~20–45 s PASYVIAI žiūri į kaimų sąrašo puolimo ženklą (DOM).
  // Ženklui atsiradus: po NIGHT_REACT_SEC (2–5 min., kaip žmogus, kurį pažadino pranešimas) „atsibunda“, perskaito tikrą laiką dorf1 ir padaro 1 FAZĘ (gynėjų pastiprinimas iš kitų kaimų, atsiimami kariai);
  // paskui vėl miega iki (atvykimas − NIGHT_DEF_BEFORE_MIN) – 2 FAZĖ: likus 12 min. resursai → kariai / likutis į kitą kaimą, likus 2,5 min. puolimo kariai išvedami.
  // Veikia tik jei žaidimas pats atnaujina ženklą atidarytame puslapyje (žr. diagnostiką žurnale: „Naktis: stebiu“)
  const NIGHT_WATCH = true, NIGHT_WATCH_EVERY = [20, 45], NIGHT_REACT_SEC = [120, 300], NIGHT_READ_MIN = 9, NIGHT_DEF_BEFORE_MIN = 15, NIGHT_DEF_AFTER_MIN = 4;
  function visibleAttackFlags() {
    const out = [];
    for (const e of document.querySelectorAll('#sidebarBoxVillageList .listEntry.village')) {
      const svg = e.querySelector('.incomingTroops svg.attack, .incomingTroops .attack'); if (!svg) continue;
      const cs = getComputedStyle(svg);
      if (cs.visibility === 'hidden' || cs.display === 'none' || +cs.opacity === 0) continue;
      out.push({ did: e.getAttribute('data-did'), name: clean((e.querySelector('.name') || {}).textContent || '').trim() });
    }
    return out;
  }
  // Sargybos langas: nuo (žinomo atvykimo − 25 min.) iki (atvykimas + 5 min.) pauzės nėra. inside – dabar langas; a – jo pradžia; next – po kiek sek. prasidės artimiausias
  function nightDefWindow() {
    const now = Date.now(); let inside = false, a = 0, next = Infinity;
    try {
      for (const t of Object.values(jget('incoming', {}) || {})) {
        if (!t || t < now - NIGHT_DEF_AFTER_MIN * 60000) continue;
        const from = t - NIGHT_DEF_BEFORE_MIN * 60000;
        if (now >= from) { inside = true; a = Math.max(a, from); } else next = Math.min(next, (from - now) / 1000);
      }
    } catch (e) {}
    return { inside, a, next };
  }
  let nightReq0 = null;
  function nightWatch() {
    try {
      if (!NIGHT_WATCH || !enabled() || /^lobby\./.test(location.hostname)) return;
      const now = Date.now();
      const busy = !!GM_getValue('chore', '') && now - (GM_getValue('choreTs', 0) || 0) < 120000;
      // a) prasidėjo sargybos langas (žinomas puolimas po ≤ 25 min.) – vieną kartą pereiti į dorf1, kad ten suveiktų gynyba
      const dw = nightDefWindow();
      if (dw.inside && !busy && (GM_getValue('defWoke', 0) || 0) < dw.a) {
        GM_setValue('defWoke', now); log('Naktis/sargyba: puolimas netrukus – einu ginti');
        return later(rand(4, 25), () => navTo('/dorf1.php'));
      }
      if (!inPause()) { nightReq0 = null; return; }
      // b) pasyviai žiūrim į ženklą
      const inc = jget('incoming', {}) || {}, ex = jget('incomingExact', {}) || {};
      const fl = visibleAttackFlags().filter(f => !(ex[f.did] && inc[f.did] && inc[f.did] > now - NIGHT_DEF_AFTER_MIN * 60000));     // jau žinomo (laikas perskaitytas) puolimo ženklas nebežadina
      if (fl.length && now - (GM_getValue('nightAlarmTs', 0) || 0) > 5 * 60000) {
        const react = rand(...NIGHT_REACT_SEC);
        GM_setValue('nightAlarmTs', now); GM_setValue('defUntil', now + (react + NIGHT_READ_MIN * 60) * 1000);
        log(`Naktis: kaimų sąraše pasirodė puolimo ženklas (${fl.map(f => f.name || f.did).join(', ')}) – „atsibudau“ po ~${Math.round(react / 60)} min., einu perskaityti laiko ir ginti`);
        return later(react, () => navTo('/dorf1.php'));
      }
      // c) diagnostika: ar žaidimas pats kreipiasi į serverį atidarytame puslapyje (tada ženklas atsinaujina pats)
      const reqs = (performance.getEntriesByType('resource') || []).filter(r => /xmlhttprequest|fetch/.test(r.initiatorType)).length;
      if (nightReq0 === null) nightReq0 = reqs;
      if (now - (GM_getValue('nightLogTs', 0) || 0) > 60 * 60000) { GM_setValue('nightLogTs', now); log(`Naktis: stebiu ženklą pasyviai; žaidimo pačio užklausų nuo pauzės pradžios: ${reqs - nightReq0}`); }
    } catch (e) {}
  }
  if (!/^lobby\./.test(location.hostname)) { const tick = () => { nightWatch(); setTimeout(tick, rand(...NIGHT_WATCH_EVERY) * 1000); }; setTimeout(tick, rand(...NIGHT_WATCH_EVERY) * 1000); }
  // DIAGNOSTIKA: kodėl skriptas kartais nutyla valandoms? Chrome gali skirtuką UŽŠALDYTI (freeze) ar IŠMESTI iš atminties (Memory Saver), o Windows – užmigti.
  // Žurnale parodys, kuris iš šių atvejų: „skirtukas užšaldytas“, „atkurtas po išmetimo“ arba „sustojo be įvykių (miegas / suspend)“
  if (!/^lobby\./.test(location.hostname)) {
    try {
      if (document.wasDiscarded) log('⚠ Chrome buvo IŠMETĘS šį skirtuką iš atminties (Memory Saver) – dėl to skriptas nedirbo; išjunk Memory Saver arba pridėk travian.com prie „visada aktyvių“');
      let frozeAt = 0, lastTick = Date.now();
      document.addEventListener('freeze', () => { frozeAt = Date.now(); });
      document.addEventListener('resume', () => { if (frozeAt) log(`⚠ Chrome buvo UŽŠALDYTAS šį skirtuką ${Math.round((Date.now() - frozeAt) / 60000)} min. (fono skirtukų taupymas) – skriptas tuo metu nedirbo`); frozeAt = 0; });
      setInterval(() => {
        const now = Date.now(), gap = now - lastTick; lastTick = now;
        if (gap > 4 * 60000 && !frozeAt) log(`⚠ Skriptas „sustojo“ ${Math.round(gap / 60000)} min. be Chrome įvykio – greičiausiai kompiuteris miegojo / užsidarė dangtis / Windows sustabdė procesą`);
      }, 20000);
    } catch (e) {}
  }
  function pauseNap() {
    const wake = pauseWakeSec(), g = rand(...PAUSE_GLANCE) * 60, dw = nightDefWindow();
    if (dw.next < wake) return { sec: dw.next + rand(5, 60), url: '/dorf1.php' };              // miegam tik iki sargybos lango pradžios (puolimas po 25 min.)
    if (!NIGHT_GLANCE || g >= wake - 120) return { sec: wake, url: '/dorf1.php' };
    const vs = allVillages(), i = vs.indexOf(String(DID));
    return { sec: g, url: vs.length > 1 ? '/dorf1.php?newdid=' + vs[(i + 1) % vs.length] : '/dorf1.php' };
  }

  function stockInfo() {
    const have = [1, 2, 3, 4].map(i => num(document.getElementById('l' + i)));
    const capE = document.querySelectorAll('.capacity');
    const cw = num(capE[0]), cg = num(capE[1]);
    const r = have.map((h, i) => h / ((i < 3 ? cw : cg) || 1));
    return { have, cw, cg, r };
  }
  function npcToday() { const d = jget('npcDay', null); return d && d.day === tzParts().day ? d.n : 0; }
  function balanceChore() {
    if (mktNoTrade()) return false;                                        // prekyba (pasiūlymai, grūdų pirkimas, NPC) išjungta mygtuku
    const st = stockInfo();
    if (!st.cw || !st.cg) return false;
    const [rw, rc, ri, rk] = st.r;
    if (NPC_TRADE && ri >= NPC_FULL && rk >= NPC_FULL && rw < 0.5 && rc < 0.5 && npcToday() < NPC_MAX_PER_DAY && Date.now() >= (GM_getValue('npcNext', 0) || 0)) {
      GM_setValue('npcNext', Date.now() + rand(40, 70) * 60000);
      startChore('npc', '/build.php?gid=17&t=0');
      return true;
    }
    // Trūksta grūdų: įdėti 1000 tos žaliavos, kurios daugiausia (mediena/molis/geležis), už 1000 grūdų (naujoko apsaugoje leidžiama tik 1:1)
    // Pirma bandoma NUPIRKTI (priimti kitų pasiūlymą „grūdai už mano žaliavą“ 1:1) – greičiau, nes grūdų rinkoje perteklius;
    // jei tinkamo nėra – įdedamas savas pasiūlymas
    const inc = jget('cropIncoming', { amt: 0, until: 0 }), incAmt = inc.until > Date.now() ? inc.amt : 0;
    if (MARKET_TRADE && !underAttack() && rk + incAmt / st.cg < CROP_BUY_BELOW && Date.now() >= (GM_getValue('cropBuyNext', 0) || 0)
        && Math.max(st.have[0], st.have[1], st.have[2]) >= CROP_BUY_MIN_GIVE + 200) {
      GM_setValue('cropBuyNext', Date.now() + rand(...CROP_BUY_EVERY) * 60000);
      startChore('cropBuy', '/build.php?gid=17&t=1');
      return true;
    }
    if (MARKET_TRADE && Date.now() >= (GM_getValue('marketNext', 0) || 0)) {
      const hi = [0, 1, 2].filter(i => st.r[i] >= MARKET_HIGH)   // grūdų turgui NIEKADA nesiūlom (prekeivių švaistymas; grūdų pertekliaus sąmoningai nekuriam).sort((a, b) => st.r[b] - st.r[a])[0];
      const lo = [0, 1, 2].filter(i => st.r[i] < MARKET_LOW).sort((a, b) => st.r[a] - st.r[b])[0];   // grūdai – atskira taisyklė (CROP_BUY_BELOW)
      if (hi !== undefined && lo !== undefined && hi !== lo) {
        GM_setValue('marketNext', Date.now() + rand(...MARKET_EVERY) * 60000);
        jset('offerPlan', { give: hi, want: lo });
        startChore('offer', '/build.php?gid=17&t=2');
        return true;
      }
    }
    return false;
  }
  // Spustelėjimas kaip žmogaus: pelė atvažiuoja keliais žingsniais, paspaudžia, palaiko ~50–140 ms, atleidžia ir „click“ gauna TAS PATS taškas
  // (anksčiau galutinis el.click() turėjo koordinates 0,0, o nuspaudimas ir atleidimas vykdavo tą pačią milisekundę – tai ryškus roboto požymys).
  // Taškas kiekvieną kartą kitas (centro link pasvertas), tad 100 paspaudimų ant to paties mygtuko nesikartoja pikselis į pikselį.
  // Pastaba: sintetiniai įvykiai turi isTrusted=false – to paslėpti neįmanoma. Funkcija grąžina Promise, bet kvietėjams laukti nebūtina.
  function hClick(el) {
    let x = 0, y = 0, o = null;
    const P = typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;
    const fire = (T, t, extra) => { try { el.dispatchEvent(new T(t, { ...o, ...extra })); } catch (e) {} };
    try {
      let r = el.getBoundingClientRect();
      if (r.top < 0 || r.bottom > innerHeight) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); r = el.getBoundingClientRect(); }
      const g = () => (Math.random() + Math.random() + Math.random()) / 3;                    // ~varpelis: dažniau arčiau vidurio, bet niekada tas pats
      x = r.left + Math.max(2, r.width * (0.12 + 0.76 * g())); y = r.top + Math.max(2, r.height * (0.15 + 0.7 * g()));
      const mk = (cx, cy) => ({ bubbles: true, cancelable: true, composed: true, view: window, clientX: cx, clientY: cy, screenX: cx + (window.screenX || 0), screenY: cy + (window.screenY || 0) + 80, button: 0, buttons: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true });
      // atvažiavimas: 2–3 tarpiniai taškai iš šono link tikslo
      const steps = 2 + (Math.random() < 0.5 ? 1 : 0);
      for (let i = 1; i <= steps; i++) {
        const k = 1 - (steps - i + 1) / (steps + 1) * 0.5;
        o = mk(x + (1 - k) * rand(-70, 70), y + (1 - k) * rand(-40, 40));
        if (i === 1) { fire(P, 'pointerover', {}); fire(MouseEvent, 'mouseover', {}); }
        fire(P, 'pointermove', {}); fire(MouseEvent, 'mousemove', {});
      }
      o = mk(x, y);
      fire(P, 'pointermove', {}); fire(MouseEvent, 'mousemove', {});
      fire(P, 'pointerdown', { buttons: 1 }); fire(MouseEvent, 'mousedown', { buttons: 1, detail: 1 });
      try { if (el.focus && /^(INPUT|BUTTON|SELECT|TEXTAREA|A)$/.test(el.tagName)) el.focus({ preventScroll: true }); } catch (e) {}
    } catch (e) { el.click(); return Promise.resolve(); }
    return new Promise(res => setTimeout(() => {
      try {
        fire(P, 'pointerup', {}); fire(MouseEvent, 'mouseup', { detail: 1 });
        if (el.disabled) { res(); return; }                                              // kaip el.click(): išjungtas mygtukas nereaguoja
        el.dispatchEvent(new MouseEvent('click', { ...o, detail: 1 }));
      } catch (e) { try { el.click(); } catch (e2) {} }
      res();
    }, rand(50, 140)));
  }
  const setInput = (el, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); ['input', 'keyup', 'change'].forEach(e => el.dispatchEvent(new Event(e, { bubbles: true }))); };
  const resName = ['mediena', 'molis', 'geležis', 'grūdai'];
  async function onNpc() {
    GM_setValue('chore', '');
    const ratio = jget('npcRatio', null); GM_setValue('npcRatio', 'null');
    const fail = () => (ratio && ratio.fb ? startChoreFast('supply', '/build.php?gid=17&t=5') : finishChore());   // gelbėjimas: NPC nepavyko – bent išsiųsti likutį į kitą kaimą
    await sleep(rand(2500, 5000));
    const open = [...document.querySelectorAll('button')].find(b => b.offsetParent && /^\s*(exchange resources|keistis resursais)\s*$/i.test(b.textContent));
    if (!open) { setStatus('NPC: mygtuko nerasta'); return fail(); }
    hClick(open);
    await sleep(rand(2000, 3500));
    const dlg = [...document.querySelectorAll('div')].filter(e => e.offsetParent && e.querySelector('input[name=desired0]')).pop();
    if (!dlg) { setStatus('NPC: langas nerastas'); return fail(); }
    const st = stockInfo();
    const total = st.have.reduce((a, b) => a + b, 0);
    if (ratio && ratio.cost) {
      // GELBĖJIMAS: viską paskirstyti pagal kario kainos santykį, kad būtų galima pastatyti kuo daugiau karių
      const sumC = ratio.cost.reduce((a, b) => a + b, 0);
      const want = ratio.cost.map(c => Math.floor(total * c / sumC));
      want[3] += total - want.reduce((a, b) => a + b, 0);
      if (want.some((v, i) => v > (i < 3 ? st.cw : st.cg))) { setStatus('NPC (gelbėjimas): netelpa – nekeičiu'); return fail(); }
      for (let i = 0; i < 4; i++) { setInput(dlg.querySelector(`input[name=desired${i}]`), String(want[i])); await sleep(rand(200, 500)); }
      await sleep(rand(700, 1200));
      const txt = clean(dlg.textContent).replace(/\s+/g, ' ');
      const redeem = [...dlg.querySelectorAll('button')].find(b => /redeem|perskirstyti resursus/i.test(b.textContent) && b.offsetParent && !b.disabled && !/disabled/.test(b.className));
      if (!/(Rest|Liko):?\s*0\b/i.test(txt) || !redeem) { setStatus('NPC (gelbėjimas): patikra nepraėjo'); log('Gelbėjimas: NPC patikra nepraėjo (gal neužtenka aukso?)'); return fail(); }
      hClick(redeem);
      log('Gelbėjimas: NPC pagal kario kainą', want.join('/'));
      await sleep(rand(2000, 3000));
      jset('trainPlan', { ...ratio.plan, dump: true, stage: 2 });
      jset('dumpPending', { did: String(DID), plan: { ...ratio.plan, dump: true, stage: 2 }, url: ratio.url, ts: Date.now() });
      return startChoreFast('train', ratio.url);                        // iškart vėl treniruoti
    }
    const manual = !!GM_getValue('npcManual', false); GM_setValue('npcManual', false);
    const keepK = manual ? Math.min(total, Math.round(0.05 * st.cg)) : Math.round(Math.min(st.have[3], NPC_KEEP * st.cg));   // ranka: grūduose paliekama ~5 %, kad nebūtų 0
    let keepI = manual ? 0 : Math.round(Math.min(st.have[2], NPC_KEEP * st.cw));
    let rest = total - keepK - keepI;
    const room = manual ? Math.floor(st.cw * 0.95) : st.cw;          // ranka: mediena ir molis po 95 %, likutis (~5 %) – geležis/grūdai
    let w = Math.min(room, Math.floor(rest / 2)), c = Math.min(room, rest - w);
    if (rest - w - c > 0) w = Math.min(room, rest - c);
    let left = total - keepK - w - c;                               // kas netilpo į medieną ir molį – į geležį, paskui į grūdus
    keepI = Math.min(left, st.cw); left -= keepI;
    const crop = keepK + left;
    if (crop > st.cg) { setStatus('NPC: netelpa – nekeičiu'); return finishChore(); }
    const want = [w, c, keepI, crop];
    for (let i = 0; i < 4; i++) { setInput(dlg.querySelector(`input[name=desired${i}]`), String(want[i])); await sleep(rand(300, 700)); }
    await sleep(rand(800, 1500));
    const txt = clean(dlg.textContent).replace(/\s+/g, ' ');
    const restOk = /(Rest|Liko):?\s*0\b/i.test(txt);
    const redeem = [...dlg.querySelectorAll('button')].find(b => /redeem|perskirstyti resursus/i.test(b.textContent) && b.offsetParent && !b.disabled && !/disabled/.test(b.className));
    let cost = redeem ? parseInt(clean(redeem.textContent).replace(/\D/g, ''), 10) || 0 : 0;
    if (redeem && !cost) cost = NPC_MAX_GOLD;          // lietuviškame lange kaina ant mygtuko nerodoma (įprastai 3 auksai) – laikome maksimumu
    if (!restOk || !redeem || !cost || cost > NPC_MAX_GOLD) { setStatus(`NPC: neatitiko patikra (likutis/kaina ${cost}) – nekeičiu`); return finishChore(); }
    hClick(redeem);
    if (!manual) jset('npcDay', { day: tzParts().day, n: npcToday() + 1 });
    log(`NPC mainai (${cost} aukso): ` + want.map((v, i) => resName[i] + ' ' + v).join(', '));
    setStatus(`NPC: mediena ${w}, molis ${c}, geležis ${keepI}, grūdai ${crop} (${cost} aukso)`);
    await sleep(rand(2500, 4000));
    finishChore();
  }
  // ---- TURGAUS PASIŪLYMAI MANO NAUDAI: kas ~valandą kiekvienas kaimas peržiūri visus pasiūlymus („Pirkti“) ir priima tuos,
  //      kur gauna ≥ TRADE_MIN_RATIO karto daugiau nei atiduoda (bet kuris resursas į bet kurį, ir grūdai). Kelionės laikas – nesvarbu ----
  const TRADE_ON = true, TRADE_MIN_RATIO = 1.3, TRADE_EVERY = [55, 70], TRADE_KEEP = 500, TRADE_KEEP_CROP = 0.10, TRADE_MAX_ACCEPT = 8, TRADE_MAX_PAGES = 30;
  function tradeChore() {
    if (!TRADE_ON || mktNoTrade() || Date.now() < (vget('tradeNext', 0) || 0)) return false;
    if (underAttack()) return false;                                       // puolamas kaimas resursų nesikaupia (išneštų)
    if (!((vget('blv', {}) || {})[17])) return false;                     // turgavietės nėra
    vset('tradeNext', Date.now() + rand(...TRADE_EVERY) * 60000);
    startChore('trade', '/build.php?gid=17&t=1');
    return true;
  }
  // Pasiūlymų eilutės iš lentelės (React): ką gaunu (offered), ką atiduodu (wanted), prekeivių kiekis, mygtukas
  function tradeRows() {
    const resIdx = { lumber: 0, wood: 0, clay: 1, iron: 2, crop: 3 };
    const icon = td => { const i = td && td.querySelector('i[class*="_small"]'); const m = i && String(i.className).match(/(lumber|wood|clay|iron|crop)_small/); return m ? resIdx[m[1]] : -1; };
    const n = td => parseInt(clean((td || {}).textContent || '').replace(/\D/g, ''), 10) || 0;
    return [...document.querySelectorAll('table.offers tr')].filter(r => r.querySelector('td.accept button')).map(r => {
      const get = icon(r.querySelector('td.offered')), gAmt = n(r.querySelector('td.offered')), give = icon(r.querySelector('td.wanted')), wAmt = n(r.querySelector('td.wanted'));
      const btn = r.querySelector('td.accept button');
      return { r, get, gAmt, give, wAmt, k: wAmt ? gAmt / wAmt : 0, merch: n(r.querySelector('td.merchants')), btn, key: [get, gAmt, give, wAmt, clean((r.querySelector('td.duration') || {}).textContent).trim()].join(':'),
        enabled: !btn.disabled && !/disabled/.test(btn.className) };
    });
  }
  // Ar šį pasiūlymą galima ir verta priimti dabar (resursų likutis, vieta sandėlyje, prekeiviai)
  function tradeOk(c, have, st, freeM) {
    if (c.get < 0 || c.give < 0 || c.get === c.give || !c.wAmt || !c.enabled) return false;
    if (c.get === 3) return false;                                                               // grūdų čia NEimam – grūdus tvarko atskiras pirkimas (iki ~50 % klėties)
    if (c.gAmt < c.wAmt * TRADE_MIN_RATIO) return false;                                         // ne mano naudai
    const keep = c.give === 3 ? Math.max(TRADE_KEEP, Math.round(TRADE_KEEP_CROP * st.cg)) : TRADE_KEEP;
    if (have[c.give] - c.wAmt < keep) return false;                                              // atiduoti per daug
    const cap = c.get === 3 ? st.cg : st.cw;
    if (have[c.get] + c.gAmt > cap * 0.95) return false;                                         // netilptų – būtų prarasta
    return c.merch <= freeM;
  }
  async function onTrade() {
    GM_setValue('chore', '');
    await sleep(rand(2500, 4000));
    const st = stockInfo(); if (!st.cw) { setStatus('turgus: sandėlio duomenų nėra'); return finishChore(); }
    const merch = () => { const m = clean(document.body.innerText).match(/(?:Merchants|Prekeiviai):?\s*(\d+)\s*\/\s*(\d+)/i); return m ? +m[1] : 0; };
    let freeM = merch();
    if (!freeM) { setStatus('turgus: laisvų prekeivių nėra'); return finishChore(); }
    // filtras „Santykis“ – rodo tik pasiūlymus, kurie ne blogesni nei 1:1 (mažiau puslapių)
    const sg = [...document.querySelectorAll('div.filterGroup')].find(g => /Santykis|Ratio/i.test((g.previousElementSibling || {}).textContent || ''));
    const sb = sg && sg.querySelector('button');
    if (sb && !/\bactive\b/.test(sb.className)) { hClick(sb); await sleep(rand(2000, 3000)); }
    // visi puslapiai: „pirmyn“ prideda po 10 eilučių
    for (let p = 0; p < TRADE_MAX_PAGES; p++) {
      const fw = document.querySelector('.pagination button.forward');
      if (!fw || /disabled/.test(fw.className)) break;
      const before = document.querySelectorAll('table.offers td.accept').length;
      hClick(fw); await sleep(rand(1200, 2000));
      if (document.querySelectorAll('table.offers td.accept').length <= before) { await sleep(1500); if (document.querySelectorAll('table.offers td.accept').length <= before) break; }
    }
    const have = st.have.slice();
    const rowsAll = tradeRows();
    const good = rowsAll.filter(c => c.gAmt >= c.wAmt * TRADE_MIN_RATIO && c.get !== c.give && c.get !== 3).length;
    let done = 0, gained = 0, gave = 0;
    const tried = new Set();
    for (let k = 0; k < TRADE_MAX_ACCEPT && freeM > 0; k++) {
      const c = tradeRows().filter(x => !tried.has(x.key) && tradeOk(x, have, st, freeM)).sort((a, b) => (b.k - a.k) || (b.gAmt - a.gAmt))[0];
      if (!c) break;
      tried.add(c.key);
      hClick(c.btn); await sleep(rand(1500, 2500));
      const dlgBtn = [...document.querySelectorAll('.dialogContents button, [class*=dialog] button')]
        .find(b => b.offsetParent && /green/.test(b.className) && !/disabled/.test(b.className) && !/atšaukti|cancel/i.test(b.textContent));
      if (dlgBtn) { hClick(dlgBtn); await sleep(rand(1500, 2500)); }
      const fm2 = merch();
      if (fm2 >= freeM) { log(`Turgus: priimti nepavyko (${c.gAmt} ${resName[c.get]} už ${c.wAmt} ${resName[c.give]})`); continue; }
      freeM = fm2; done++; gained += c.gAmt; gave += c.wAmt;
      have[c.give] -= c.wAmt; have[c.get] += c.gAmt;
      log(`Turgus: PRIIMTA – gaunu ${c.gAmt} ${resName[c.get]} už ${c.wAmt} ${resName[c.give]} (1:${c.k.toFixed(2)})`);
      await sleep(rand(1200, 2500));
    }
    setStatus(done ? `turgus: priimta ${done} pasiūl. – gauta ${gained}, atiduota ${gave}` : `turgus: pasiūlymų ${rowsAll.length}, mano naudai (≥1:${TRADE_MIN_RATIO}) ${good}, tinkamų priimti nėra`);
    if (!done) log(`Turgus: peržiūrėta ${rowsAll.length}, mano naudai ${good}, priimti netinka (resursai/vieta/prekeiviai)`);
    finishChore();
  }
  async function onCropBuy() {
    GM_setValue('chore', '');
    await sleep(rand(2500, 4500));
    const st = stockInfo();
    const pageTxt = clean(document.body.innerText);
    const mm = pageTxt.match(/(?:Merchants|Prekeiviai):?\s*(\d+)\s*\/\s*(\d+)/i);
    const freeM = mm ? +mm[1] : 0;
    const resIdx = { lumber: 0, wood: 0, clay: 1, iron: 2, crop: 3 };
    const icon = td => { const i = td && td.querySelector('i[class*="_small"]'); const m = i && String(i.className).match(/(lumber|wood|clay|iron|crop)_small/); return m ? resIdx[m[1]] : -1; };
    const n = td => parseInt(clean((td || {}).textContent || '').replace(/\D/g, ''), 10) || 0;
    const mins = t => { const m = clean(t || '').match(/(\d+):(\d+):(\d+)/); return m ? (+m[1]) * 60 + (+m[2]) + (+m[3]) / 60 : 999; };
    const room = st.cg - st.have[3];
    // 1:1 – tik kai apsauga tikrai dar galioja: iki nuskaitytos pabaigos (protEnd) IR apsaugos užrašas matytas per paskutines 15 min.; kitu atveju – tik 1:2
    const isProt = Date.now() < (GM_getValue('protEnd', 0) || 0) && (/naujoko apsaug|beginner.?s protection/i.test(pageTxt) || Date.now() - (GM_getValue('protSeen', 0) || 0) < 15 * 60000);
    const ratio = isProt ? 1 : CROP_RATIO_FREE;
    const inc0 = jget('cropIncoming', { amt: 0, until: 0 });
    let incAmt = inc0.until > Date.now() ? inc0.amt : 0, incUntil = inc0.until || 0;
    let target = Math.round(CROP_BUY_TO * st.cg) - st.have[3] - incAmt;   // kiek dar trūksta iki ~50 %
    // filtras „Ieškau: grūdai“ – kad sąraše būtų tik grūdų pasiūlymai (kitaip jie gali būti kituose puslapiuose)
    const fg = [...document.querySelectorAll('div.filterGroup')].find(g => g.offsetParent && /Ieškau|Search/i.test((g.previousElementSibling || {}).textContent || ''));
    const cropF = fg && fg.querySelectorAll('button')[3];
    if (cropF && !/\bactive\b/.test(cropF.className)) { hClick(cropF); await sleep(rand(2000, 3000)); }
    const have = st.have.slice();
    let freeNow = freeM, bought = 0, rowsN = 0;
    const pick = () => {
    const rows = [...document.querySelectorAll('table.offers tr')].filter(r => r.querySelector('td.accept button'));
    rowsN = rows.length;
    return rows.map(r => ({
      r, get: icon(r.querySelector('td.offered')), gAmt: n(r.querySelector('td.offered')),
      give: icon(r.querySelector('td.wanted')), wAmt: n(r.querySelector('td.wanted')),
      merch: n(r.querySelector('td.merchants')), dur: mins((r.querySelector('td.duration') || {}).textContent),
      btn: r.querySelector('td.accept button'),
    })).filter(c => c.get === 3 && c.give >= 0 && c.give <= 2 && c.gAmt >= c.wAmt * ratio      // gaunam grūdų ≥ santykis × atiduodama
      && c.wAmt <= have[c.give] - 200 && c.gAmt <= room - bought && c.gAmt <= target + 500
      && c.merch <= freeNow && c.dur <= CROP_BUY_MAX_MIN
      && !/disabled/.test(c.btn.className) && !c.btn.disabled)
      .sort((a, b) => (b.gAmt - a.gAmt) || (a.dur - b.dur));
    };
    // perkama iki ~50 % klėties: iki 3 pasiūlymų vienu kartu
    for (let k = 0; k < 3 && target > 0; k++) {
      const c = pick()[0];
      if (!c) break;
      hClick(c.btn);
      await sleep(rand(1500, 2500));
      // jei atsidaro patvirtinimo langas – spausti jo žalią mygtuką (ne „Atšaukti“)
      const dlgBtn = [...document.querySelectorAll('.dialogContents button, [class*=dialog] button')]
        .find(b => b.offsetParent && /green/.test(b.className) && !/disabled/.test(b.className) && !/atšaukti|cancel/i.test(b.textContent));
      if (dlgBtn) { hClick(dlgBtn); await sleep(rand(1500, 2500)); }
      const mm2 = clean(document.body.innerText).match(/(?:Merchants|Prekeiviai):?\s*(\d+)\s*\/\s*(\d+)/i);
      const ok = mm2 ? +mm2[1] < freeNow : null;
      log(`Turgus: priimu ${c.gAmt} grūdų už ${c.wAmt} ${resName[c.give]} (${Math.round(c.dur)} min.) – ${ok === false ? 'NEPAVYKO?' : 'priimta'}`);
      if (ok === false) { setStatus('turgus: pasiūlymo priimti nepavyko (prekeiviai nepasikeitė)'); break; }
      freeNow = mm2 ? +mm2[1] : freeNow - c.merch;
      have[c.give] -= c.wAmt; bought += c.gAmt; target -= c.gAmt;
      incUntil = Math.max(incUntil, Date.now() + (c.dur + 5) * 60000);
      jset('cropIncoming', { amt: incAmt + bought, until: incUntil });
      await sleep(rand(1500, 3000));
    }
    if (bought) { setStatus(`turgus: nupirkta ${bought} grūdų (santykis ${ratio === 1 ? '1:1' : '1:' + ratio})`); return finishChore(); }
    {
      log(`Turgus: tinkamo grūdų pasiūlymo nėra (eilučių ${rowsN}, laisvų prekeivių ${freeM}, santykis 1:${ratio}) – dedu savo`);
      const give = [0, 1, 2].sort((a, b) => st.have[b] - st.have[a])[0];
      if (st.have[give] >= CROP_BUY_AMT + 300) { jset('offerPlan', { give, want: 3, amount: CROP_BUY_AMT, ratio }); startChore('offer', '/build.php?gid=17&t=2'); return; }
      setStatus('turgus: grūdų pirkti nėra ko (ir savo pasiūlymui per mažai)');
      return finishChore();
    }
    finishChore();
  }
  async function onOffer() {
    GM_setValue('chore', '');
    await sleep(rand(2500, 5000));
    const plan = jget('offerPlan', null);
    const pageTxt = clean(document.body.innerText);
    const mm = pageTxt.match(/(?:Merchants|Prekeiviai):?\s*(\d+)\s*\/\s*(\d+)/i);
    const freeM = mm ? +mm[1] : 0;
    const capM = parseInt(((pageTxt.match(/(?:Capacity per merchant|Prekeivio talpa):?\s*([\d,.\s]+)/i) || [])[1] || '0').replace(/\D/g, ''), 10) || 0;
    const create = [...document.querySelectorAll('button')].find(b => b.offsetParent && /^\s*(create offer|sukurti pasiūlymą)\s*$/i.test(b.textContent));
    if (!plan || !create || !freeM || !capM) { setStatus('turgus: laisvų pirklių nėra / forma kitokia'); return finishChore(); }
    const st = stockInfo();
    let amount = plan.amount ? Math.min(plan.amount, freeM * capM, st.have[plan.give])
                             : Math.min(Math.min(MARKET_MERCHANTS, freeM) * capM, Math.floor(st.have[plan.give] * 0.5));
    amount = Math.floor(amount / 100) * 100;
    if (amount < 300) { setStatus('turgus: per mažai siūlyti'); return finishChore(); }
    hClick(create);
    await sleep(rand(1500, 2500));
    const dlg = [...document.querySelectorAll('div')].filter(e => e.offsetParent && /I'm offering|Siūlau/i.test(e.textContent) && /I'm searching|Ieškau/i.test(e.textContent)).pop();
    if (!dlg) { setStatus('turgus: pasiūlymo langas nerastas'); return finishChore(); }
    const sel = [...dlg.querySelectorAll('button.selectResource')];
    const ins = [...dlg.querySelectorAll('input[type=text]')];
    if (sel.length < 8 || ins.length < 2) { setStatus('turgus: pasiūlymo forma kitokia'); return finishChore(); }
    hClick(sel[plan.give]); await sleep(rand(500, 1000));
    setInput(ins[0], String(amount)); await sleep(rand(500, 1000));
    hClick(sel[4 + plan.want]); await sleep(rand(500, 1000));
    const wantAmt = plan.want === 3 ? Math.floor(amount * (plan.ratio || MARKET_CROP_RATIO) / 100) * 100 : amount;   // grūdų pirkimas: apsaugoje 1:1, vėliau 1:2
    setInput(ins[1], String(wantAmt)); await sleep(rand(700, 1300));
    const ok = [...dlg.querySelectorAll('button')].find(b => /^\s*(create offer|sukurti pasiūlymą)\s*$/i.test(b.textContent) && !b.disabled && !/disabled/.test(b.className));
    if (!ok || +ins[0].value !== amount || +ins[1].value !== wantAmt) { setStatus('turgus: pasiūlymo neužpildžiau – nekuriu'); return finishChore(); }
    hClick(ok);
    log(`Turgus: siūlau ${amount} ${resName[plan.give]} už ${wantAmt} ${resName[plan.want]}`);
    setStatus(`turgus: ${amount} ${resName[plan.give]} → ${wantAmt} ${resName[plan.want]}`);
    await sleep(rand(2000, 3500));
    finishChore();
  }

  // v23.01: PLATI APŽVALGA. Žemėlapis apžvelgiamas aplink KIEKVIENĄ karinį kaimą (centras – to kaimo koordinatės, nepriklausomai nuo to, kuris kaimas aktyvus;
  //  anksčiau centras buvo aktyvus kaimas, todėl pasikeitus kaimui apžvalga prasidėdavo iš naujo ir tolimesni langai beveik niekada nebūdavo pasiekti):
  //  • vidus (±55 × ±45 lauk.) – kas FARM_EVERY; • išorinis žiedas iki FARM_FAR lauk. – kas FARM_FAR_EVERY (smulkūs kaimai toli – irgi grobis, kariai nestovi).
  //  Išoriniame žiede neįrašomi: < FARM_FAR_MIN_POP gyv., „nepulti“ / savo aljanso, žymiai didesnių žaidėjų kaimai (jų vis tiek nepuolam) – kad duomenys neišpūstų.
  const FARM_FAR = 100, FARM_FAR_EVERY = [1800, 2400], FARM_FAR_MIN_POP = 20, FARM_HIST_MAX = 20;
  function farmTasks() {
    const mil = ownVillageList().filter(v => v.x != null && MILITARY_ROLES.includes(roleOf(v.did)));
    const cs = mil.length ? mil : (() => { const v = villageXY(); return v ? [{ did: DID, x: v.x, y: v.y }] : []; })();
    return cs.flatMap(v => ['in', 'out'].map(ring => ({ did: String(v.did), x: v.x, y: v.y, ring, due: GM_getValue('farmNx_' + v.did + '_' + ring, 0) || 0 })));
  }
  function farmChore() {
    if (!FARM_WATCH || Date.now() < (GM_getValue('farmNext', 0) || 0)) return false;
    const now = Date.now();
    let t = jget('farmTask', null);                                        // nebaigta apžvalga – tęsiam ją
    const ts = farmTasks();
    if (!t || !ts.some(q => q.did === t.did && q.ring === t.ring && q.x === t.x && q.y === t.y)) t = ts.filter(q => q.due <= now).sort((a, b) => (a.ring === 'in' ? 0 : 1) - (b.ring === 'in' ? 0 : 1) || a.due - b.due)[0] || null;
    if (!t) { const nx = Math.min(...ts.map(q => q.due), now + 3600000); GM_setValue('farmNext', Math.max(now + 10 * 60000, nx)); return false; }
    jset('farmTask', { did: t.did, x: t.x, y: t.y, ring: t.ring });
    GM_setValue('farmNext', now + rand(...SWEEP_GAP) * 60000);
    startChore('farmScan', `/karte.php?x=${t.x}&y=${t.y}`);
    return true;
  }
  async function onFarmScan() {
    GM_setValue('chore', '');
    await sleep(rand(3000, 7000));
    const task = jget('farmTask', null) || (() => { const v0 = villageXY() || vget('xy', null); return v0 ? { did: DID, x: v0.x, y: v0.y, ring: 'in' } : null; })();
    if (!task) return finishChore();
    const v = { x: task.x, y: task.y }, outer = task.ring === 'out';
    const farms = jget('farms', {});
    const now = Date.now();
    const strip = t => String(t || '').replace(/&#x[0-9a-f]+;/gi, '').replace(/<[^>]+>/g, ' ').replace(/[\u200e\u200f\u202a-\u202e]/g, '');
    const tribeName = { v1: 'romėnai', v2: 'germanai', v3: 'galai', v5: 'natarai', v6: 'egiptiečiai', v7: 'hunai', v8: 'spartiečiai', v9: 'vikingai' };
    let seen = 0, myUid = GM_getValue('myUid', 0), partial = false, sw = null;
    const inBox = (dx, dy) => Math.abs(dx) <= FARM_RADIUS * 11 && Math.abs(dy) <= FARM_RADIUS * 9;
    const wins = () => outer ? spiralWins(v.x, v.y, Math.ceil(FARM_FAR / 11), Math.ceil(FARM_FAR / 9), 11, 9, (dx, dy) => Math.hypot(dx, dy) <= FARM_FAR + 6 && !inBox(dx, dy))
                             : spiralWins(v.x, v.y, FARM_RADIUS, FARM_RADIUS, 11, 9);
    try {
      sw = await sweepStep('farm_' + task.did + '_' + task.ring, `${v.x}|${v.y}|${task.ring}|${outer ? FARM_FAR : FARM_RADIUS}`, wins, pos => {
        for (const t of (pos.tiles || [])) {
          if (!/\{k\.dt\}/.test(t.title || '') || !t.did) continue;
          if (t.position.x === v.x && t.position.y === v.y) {
            myUid = t.uid; GM_setValue('myUid', myUid);
            const myAlly = ((strip(t.text).match(/\{k\.allianz\}\s*(.*?)\s*\{k\.volk\}/) || [])[1] || '').trim();
            GM_setValue('myAlly', myAlly); GM_setValue('myAid', t.aid || 0);
            continue;
          }
          const tx = strip(t.text);
          const pop = parseInt((tx.match(/\{k\.einwohner\}\s*(\d+)/) || [])[1], 10);
          if (isNaN(pop)) continue;
          if (myUid && t.uid === myUid) continue;                          // savi kaimai
          if (outer && !farms[t.did]) {                                     // v23.01: tolimas žiedas – tik tai, ką gali tekti plėšti
            const pl = ((tx.match(/\{k\.spieler\}\s*(.*?)\s*\{k\.einwohner\}/) || [])[1] || '').trim(), al = ((tx.match(/\{k\.allianz\}\s*(.*?)\s*\{k\.volk\}/) || [])[1] || '').trim();
            const q = { player: pl, ally: al, uid: t.uid, aid: t.aid || 0 };
            if (pop < FARM_FAR_MIN_POP || isMyAlly(q) || plBigPop(q, now)) continue;
          }
          const f = farms[t.did] || { hist: [] };
          f.name = strip(t.title).replace(/\{k\.dt\}/, '').trim();
          f.player = ((tx.match(/\{k\.spieler\}\s*(.*?)\s*\{k\.einwohner\}/) || [])[1] || '').trim();
          f.ally = ((tx.match(/\{k\.allianz\}\s*(.*?)\s*\{k\.volk\}/) || [])[1] || '').trim();
          f.tribe = tribeName[(tx.match(/\{a\.(v\d+)\}/) || [])[1]] || '';
          f.uid = t.uid; f.aid = t.aid || 0; f.x = t.position.x; f.y = t.position.y;
          const last = f.hist[f.hist.length - 1];
          if (!last || now - last[0] > 30 * 60000) f.hist.push([now, pop]);
          if (f.hist.length > FARM_HIST_MAX) f.hist = f.hist.slice(-FARM_HIST_MAX);
          f.seen = now;
          farms[t.did] = f; seen++;
        }
        jset('farms', farms);
      });
      partial = !sw.done;
    } catch (e) { log('Fermų stebėjimo klaida:', e && e.message); partial = true; }
    if (partial) GM_setValue('farmNext', Date.now() + rand(...SWEEP_GAP) * 60000);       // apžvalga nebaigta – tęsim po kelių minučių
    else {
      GM_setValue('farmNx_' + task.did + '_' + task.ring, Date.now() + rand(...(outer ? FARM_FAR_EVERY : FARM_EVERY)) * 60000); GM_setValue('farmTask', '');
      GM_setValue('farmNext', Date.now() + rand(...SWEEP_GAP) * 60000);   // kitas karinis kaimas / žiedas – netrukus
      for (const k of Object.keys(farms)) if (now - (farms[k].seen || 0) > 7 * 86400000 || farms[k].uid === myUid) delete farms[k];   // dingę / savi
      log(`Fermų apžvalga baigta: ${task.ring === 'out' ? 'tolimas žiedas iki ' + FARM_FAR : 'vidus ±55'} lauk. aplink ${task.x}|${task.y}`);
    }
    jset('farms', farms);
    log(`Fermų stebėjimas: kaimų ${seen}`);
    setStatus(`stebimi kaimai: ${Object.keys(farms).length}`);
    finishChore();
  }
  // Fermos būsena: lyginamas dabartinis gyventojų skaičius su seniausiu per FARM_INACTIVE_H langą
  function farmStatus(f) {
    const h = f.hist || [];
    if (h.length < 2) return { st: 'naujas', d24: null, span: 0 };
    const now = Date.now(), cur = h[h.length - 1][1];
    const span = (h[h.length - 1][0] - h[0][0]) / 3600000;
    const old = h.find(x => now - x[0] <= 24 * 3600000) || h[0];
    const d24 = cur - old[1];
    // kiek valandų gyventojai neaugo (nuo paskutinio augimo)
    let flatSince = h[h.length - 1][0];
    for (let i = h.length - 1; i > 0; i--) { if (h[i][1] > h[i - 1][1]) break; flatSince = h[i - 1][0]; }
    const flatH = (h[h.length - 1][0] - flatSince) / 3600000;
    const st = flatH >= 2 * FARM_INACTIVE_H ? 'NEAKTYVUS' : flatH >= FARM_INACTIVE_H ? 'galbūt neaktyvus' : 'aktyvus';
    return { st, d24, span, flatH };
  }
  function showFarms() {
    const old = document.getElementById('abFarms'); if (old) { old.remove(); return; }
    const v = vget('xy', null) || { x: 0, y: 0 };
    const farms = jget('farms', {});
    const rank = { NEAKTYVUS: 0, 'galbūt neaktyvus': 1, naujas: 2, aktyvus: 3 };
    const rows = Object.values(farms).map(f => ({ ...f, ...farmStatus(f), dist: Math.hypot(f.x - v.x, f.y - v.y), pop: (f.hist[f.hist.length - 1] || [0, 0])[1] }))
      .sort((a, b) => (rank[a.st] - rank[b.st]) || (a.dist - b.dist));
    const box = document.createElement('div');
    box.id = 'abFarms';
    box.style.cssText = 'position:fixed;top:60px;left:50%;transform:translateX(-50%);z-index:100000;background:#fffaf0;color:#222;border:2px solid #864;border-radius:8px;padding:10px;max-height:75vh;overflow:auto;font:12px sans-serif;box-shadow:0 4px 20px rgba(0,0,0,.4);min-width:640px';
    const esc = t => String(t).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    const color = st => st === 'NEAKTYVUS' ? '#c00' : st === 'galbūt neaktyvus' ? '#b60' : st === 'naujas' ? '#666' : '#383';
    box.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px"><b>Potencialios fermos (${rows.length} kaimų)</b><button id="abFarmsX" style="border:0;background:#864;color:#fff;border-radius:4px;padding:2px 8px;cursor:pointer">✕</button></div>
      <div style="color:#555;margin-bottom:6px">„Neaktyvus“ – gyventojai neauga ${2 * FARM_INACTIVE_H}+ val.; „galbūt“ – ${FARM_INACTIVE_H}+ val. Stebima kas ~${Math.round(FARM_EVERY[0] / 60)}–${Math.round(FARM_EVERY[1] / 60)} val.</div>
      <table style="border-collapse:collapse;width:100%"><tr style="background:#eadbc8"><th style="text-align:left;padding:3px">Būsena</th><th style="text-align:left">Žaidėjas</th><th style="text-align:left">Kaimas</th><th>Koord.</th><th>Atst.</th><th>Gyv.</th><th>Per 24 h</th><th>Neauga</th><th style="text-align:left">Aljansas</th><th style="text-align:left">Gentis</th></tr>
      ${rows.map(r => `<tr style="border-top:1px solid #e5d8c5"><td style="padding:3px;color:${color(r.st)};font-weight:bold">${r.st}</td><td>${esc(r.player)}</td><td>${esc(r.name)}</td><td style="text-align:center"><a href="/karte.php?x=${r.x}&y=${r.y}">${r.x}|${r.y}</a></td><td style="text-align:right">${r.dist.toFixed(1)}</td><td style="text-align:right">${r.pop}</td><td style="text-align:right">${r.d24 === null ? '–' : (r.d24 > 0 ? '+' : '') + r.d24}</td><td style="text-align:right">${r.flatH === undefined ? '–' : Math.round(r.flatH) + ' h'}</td><td>${esc(r.ally)}</td><td>${esc(r.tribe)}</td></tr>`).join('')}
      </table>`;
    document.body.appendChild(box);
    document.getElementById('abFarmsX').onclick = () => box.remove();
  }

  function villagePop() {
    const m = (document.body.innerText || '').match(/(?:Population|Gyventojų skaičius):*\s*([\d.,\u202a-\u202e]+)/i);
    return m ? parseInt(m[1].replace(/\D/g, ''), 10) || 0 : 0;
  }
  // ===== KARIŲ GAMYBA PAGAL KAIMĄ (mygtukas „Kariai“) =====
  // Kiekvienam kaimui: AUTO (skripto logika), IŠJUNGTA arba PASIRINKTA (tavo kariai ir „iki kiek“ – skaičiuojami visi šio kaimo kariai: namie ir išėję)
  const UNITS_R = {
    t1: { n: 'Legionierius', g: 19, up: 1 }, t2: { n: 'Pretorionas', g: 19, up: 1 }, t3: { n: 'Imperionas', g: 19, up: 1 },
    t4: { n: 'Raitas legatas', g: 20, up: 2 }, t5: { n: 'Imperatoriaus raitelis', g: 20, up: 3 }, t6: { n: 'Cezario raitelis', g: 20, up: 4 },
    t7: { n: 'Mūradaužys', g: 21, up: 3 }, t8: { n: 'Ugninė katapulta', g: 21, up: 6 },
  };
  const UCOST = { t1: [120, 100, 150, 30], t2: [100, 130, 160, 70], t3: [150, 160, 210, 80], t4: [140, 160, 20, 40], t5: [550, 440, 320, 100], t6: [550, 640, 800, 180], t7: [900, 360, 500, 70], t8: [950, 1350, 600, 90] };   // romėnų kainos
  // PERPILDYMAS: perteklius virsta TIK naudingais kariais – tais, kuriuos pažymėjai lange „Kariai“ (numatytai Legionieriai ir Imperatoriaus raiteliai).
  // „Iki kiek“ ribos ir eilės ilgis čia negalioja – kol sandėlis pilnas, gaminama (perteklius turi būti sunaudotas, ne bėgti per kraštus).
  // Iš pažymėtų renkamas tas, kuris daugiausia sunaudoja BĖGANČIO per kraštus resurso (pvz. geležies)
  const OVF_UNITS_DEF = ['t1', 't5'];
  const ovfUnits = () => { const l = jget('ovfUnits', null); return Array.isArray(l) ? l : OVF_UNITS_DEF; };
  function ovfPick() {
    const st = stockInfo(), lv = vget('blv', {}) || {}, full = vget('trainFull', {}) || {}, now = Date.now();
    const capOf = k => (k < 3 ? st.cw : st.cg) || 1, thr = ROLE === 'HAMMER' ? OVF_TRAIN_H : OVF_TRAIN;
    const hot = [0, 1, 2, 3].filter(k => st.have[k] / capOf(k) >= thr);
    const sink = u => {
      const c = UCOST[u]; if (!c || !hot.length) return 0;
      const n = Math.floor(Math.min(...st.have.map((h, i) => (h * 0.9) / c[i])));
      return n < 1 ? 0 : hot.reduce((a, k) => a + Math.min(n * c[k], st.have[k] - OVF_KEEP * capOf(k)) / capOf(k), 0);
    };
    const why = [];
    const cand = ovfUnits().filter(u => {
      const R = UNITS_R[u]; if (!R) return false;
      if ((lv[R.g] || 0) < 1) { why.push(`${R.n}: nėra pastato`); return false; }
      if (full[u] > now) { why.push(`${R.n}: neištirtas`); return false; }
      if (QCAP_ROLE && !emergOn() && Math.max(0, ((vget('qEnd', {}) || {})[R.g] || 0) - now) / 3600000 >= hCapH()) { why.push(`${R.n}: eilė ≥ ${HAMMER_Q_FULL_H} val.`); return false; }   // v22.72
      return true;
    }).map(u => ({ u, s: sink(u) })).filter(x => x.s > 0).sort((a, b) => b.s - a.s);
    return { best: cand[0] || null, hot, why };
  }
  function ovfTrain() {
    if (!GM_getValue('trainOn', true)) return false;
    if (starveRisk()) { setStatus('perpildymas: grūdų balansas neigiamas – kariai negaminami'); return false; }
    const { best: b, hot, why } = ovfPick();
    if (!b) { setStatus('perpildymas: negaliu gaminti pažymėtų karių' + (why.length ? ' (' + why.join(', ') + ')' : '')); return false; }
    jset('trainPlan', { unit: b.u, label: UNITS_R[b.u].n, share: 0.9, max: 500, ahead: 0, ovf: true, hot });
    log(`PERPILDYMAS: ${['mediena', 'molis', 'geležis', 'grūdai'].filter((x, k) => hot.includes(k)).join(', ')} → ${UNITS_R[b.u].n}`);
    startChore('train', '/build.php?gid=' + UNITS_R[b.u].g);
    return true;
  }
  // EI – PIRMA: kai PASIRINKTA gamyboje yra ir EI (Arklidė), ir kiti kariai (legionieriai…), kiti kariai leidžiami TIK kai EI eilė Arklidėje jau ≥ EI_FIRST_QUEUE_MIN min.
  // (kitaip – gaminami EI); be to, kitiems kariams paliekamas rezervas EI_RESERVE_N EI kainos, kad nenurautų resursų iš kito EI. EI neišrasti / pasiekė „iki kiek“ – taisyklė neveikia
  const EI_FIRST = true, EI_FIRST_QUEUE_MIN = 60, EI_RESERVE_N = 3;
  const CUSTOM_SHARE = 0.25;         // PASIRINKTA: vienu kartu – iki tokios atsargų dalies
  const CUSTOM_MAX_BATCH = 40;       // ir ne daugiau tiek vienetų
  const CUSTOM_EVERY = [20, 40];     // kas kiek min. tikrinti
  // REZERVAS KARIAMS: kai kaime gaminami kariai, TRAIN_RES_PCT valandinės gamybos (kiekvienos žaliavos) atidedama kariams –
  // statybos šių resursų neliečia (laukia, kol virš rezervo užteks). Rezervas kaupiasi iki TRAIN_RES_CAP_H valandų, treniruojant – sunaudojamas
  const TRAIN_RES_PCT = 0.6, TRAIN_RES_CAP_H = 3, TRAIN_RES_MAX_BATCH = 200, TRAIN_RES_MIN_POP = 500;
  // Visų savų kaimų populiacija: žemėlapio langelio duomenys (villPop, atnaujinami ≤ kas val.) arba šio kaimo puslapyje matyta reikšmė – imam didesnę kiekvienam kaimui
  function totalPop() {
    const pn = villagePop(); if (pn > 0) vset('popSeen', pn);
    const c = jget('villPop', null), p = (c && c.p) || {};
    let sum = 0;
    for (const v of ownVillageList()) sum += Math.max(+p[v.did] || 0, +GM_getValue('popSeen@' + v.did, 0) || 0);
    return sum;
  }
  function trainActive() {
    if (!GM_getValue('trainOn', true) || !GM_getValue('buildOn', true) || settlerSaving()) return false;
    const tc = trainCfgFor(DID);
    if (tc.mode === 'off') return false;
    if (tc.mode === 'custom') {
      const lv = vget('blv', {}) || {}, full = vget('trainFull', {}) || {};
      return Object.entries(tc.units || {}).some(([u, m]) => m > 0 && UNITS_R[u] && (lv[UNITS_R[u].g] || 0) >= 1 && !(full[u] > Date.now()));
    }
    // AUTO: rezervas tik jei kaime YRA kuo gaminti (Kareivinės / Arklidės ≥ 1). Anksčiau naujas HAMMER kaimas be kareivinių laikė ~1,8 val. gamybos
    // rezerve kariams, kurių negalėjo gaminti – laukai „laukė“, nors resursų buvo daug (gyvai: rezervas 1521/1427/821/198 prie 1588/1588/1477/1368).
    const lvB = vget('blv', {}) || {};
    return MILITARY_ROLES.includes(ROLE) && ((lvB[19] || 0) >= 1 || (lvB[20] || 0) >= 1);
  }
  // dorf1: rezervas papildomas pagal praėjusį laiką ir valandinę gamybą (#production); grąžina [mediena, molis, geležis, grūdai]
  function trainReserve() {
    const now = Date.now();
    let r = vget('trainRes', null) || { r: [0, 0, 0, 0], ts: now };
    if (!trainActive()) { vset('trainRes', { r: [0, 0, 0, 0], ts: now }); return [0, 0, 0, 0]; }
    // Rezervas kariams įjungiamas tik kai VISŲ savų kaimų populiacija ≥ TRAIN_RES_MIN_POP: iki tol augimas svarbiau už kariuomenę
    const tp = totalPop();
    if (tp < TRAIN_RES_MIN_POP) {
      vset('trainRes', { r: [0, 0, 0, 0], ts: now });
      if (now - (GM_getValue('popGateLog', 0) || 0) > 3 * 3600000) { GM_setValue('popGateLog', now); log(`Rezervas kariams neįjungtas: bendra populiacija ${tp || '(nežinoma)'} < ${TRAIN_RES_MIN_POP}`); }
      return [0, 0, 0, 0];
    }
    const prod = [...document.querySelectorAll('#production .num')].map(e => parseInt(clean(e.textContent).replace(/[^\d-]/g, ''), 10) || 0);
    if (prod.length >= 4) {
      const h = Math.max(0, Math.min(now - (r.ts || now), 2 * 3600000)) / 3600000;
      r = { r: r.r.map((v, i) => Math.min(v + Math.max(0, prod[i]) * TRAIN_RES_PCT * h, Math.max(0, prod[i]) * TRAIN_RES_PCT * TRAIN_RES_CAP_H)), ts: now, prod: prod.slice(0, 4) };
      vset('trainRes', r);
    }
    return r.r.map(v => Math.round(v));
  }
  function trainCfgFor(did) {
    const c = jget('trainCfg', {})[did];
    if (c && c.mode) return c;                                              // ranka nustatyta („Kariai“ langas) – gerbiam visada
    // v22.54: nenustatytas kaimas (pvz. ką tik įkurtas) – AUTO: skripto logika pagal vaidmenį (DEF/RESOURCE – kariai tik kai kaimas pastatytas
    // arba sandėlis persipildo; HAMMER/OFF – įprasta karių logika). Anksčiau numatytasis buvo IŠJUNGTA – naujas kaimas likdavo be karių logikos.
    if (roleOf(did) === 'HAMMER') return { mode: HAMMER_TRAIN ? 'auto' : 'off', units: {} };
    return { mode: 'auto', units: {} };
  }
  async function ownedTroops(maxMin = 30, want = true) {                 // visi šio kaimo kariai (namie + išėję + grįžtantys) iš Susibūrimo vietos (atidarytos)
    try {
      const d = navDoc('/build.php?gid=16&tt=1', maxMin, want);
      if (!d) return null;
      const name = ownVillageName(), c = {};
      for (const t of d.querySelectorAll('table.troop_details')) {
        const role = clean((t.querySelector('thead td.role') || {}).textContent || '').trim();
        if (!name || role !== name) continue;
        [...t.querySelectorAll('tbody.units tr td.unit')].forEach((td, i) => { const k = 't' + (i + 1); c[k] = (c[k] || 0) + (parseInt(clean(td.textContent).replace(/\D/g, ''), 10) || 0); });
      }
      const all = jget('troopCnts', {}); all[DID] = { ts: Date.now(), c }; jset('troopCnts', all);
      return c;
    } catch (e) { return null; }
  }
  function queuedOnPage(unit) {                                          // šiame pastate jau treniruojami (eilėje)
    const num = unit.slice(1);
    return [...document.querySelectorAll('table.under_progress tr, .under_progress tr')].filter(r => r.querySelector(`img.u${num}`))
      .reduce((a, r) => a + (parseInt((clean(r.textContent).match(/\d+/) || ['0'])[0], 10) || 0), 0);
  }
  // Keli kariai „PASIRINKTA“: renkamas tas, kuriam iki šiol IŠLEISTA MAŽIAUSIAI resursų (lygiai resursų kiekvienam tipui, ne vienetų).
  // Naujai pridėtas tipas pradeda nuo mažiausios esamos sumos (kad ilgai negamintų vien jo).
  function pickBalanced(units, spent) {
    if (!units.length) return [];
    const known = units.filter(([u]) => spent[u] != null).map(([u]) => spent[u]);
    const base = known.length ? Math.min(...known) : 0;
    for (const [u] of units) if (spent[u] == null) spent[u] = Math.max(0, base - 1);   // naujas tipas – vos mažiau už mažiausią (pirmas eina jis, paskui – lygiai)
    return units.slice().sort((a, b) => spent[a[0]] - spent[b[0]])[0];
  }
  function trainCustom(tc) {
    if (!GM_getValue('trainOn', true)) return false;
    if (Date.now() < (vget('trainNext', 0) || 0)) {                       // eilė į priekį – kai kurio pastato eilė baigiasi, nelaukti įprasto laiko
      const ah = +tc.ahead || 0, qE = vget('qEnd', {}) || {};
      const due = ah > 0 && Object.entries(tc.units || {}).some(([uu, m]) => m > 0 && UNITS_R[uu] && Date.now() > (vget('qChk', 0) || 0) && (qE[UNITS_R[uu].g] || 0) - Date.now() < ah * 60000 / 2);
      if (!due) return false;
    }
    const fcEl = document.getElementById('stockBarFreeCrop');
    const fc = fcEl ? parseInt(clean(fcEl.textContent).replace(/[^\d-]/g, ''), 10) : 0;
    const lv = vget('blv', {}) || {}, full = vget('trainFull', {}) || {};
    const units = Object.entries(tc.units || {}).filter(([u, m]) => m > 0 && UNITS_R[u] && (lv[UNITS_R[u].g] || 0) >= 1 && !(full[u] > Date.now()));
    if (!units.length) return false;
    const spent = vget('trainSpent', {}) || {};
    // EILĖ Į PRIEKĮ: jei nustatyta (pvz. 30 min.) – pirmiau tas pastatas, kurio eilė trumpiausia ir trumpesnė už nustatytą
    const ahead = +tc.ahead || 0, qEnd = vget('qEnd', {}) || {}, now = Date.now();
    const eiFirst = EI_FIRST && units.some(([u]) => u === 't5') && units.some(([u]) => UNITS_R[u].g !== 20);
    const eiQ = (qEnd[20] || 0) - now;
    const eiBlock = eiFirst && eiQ < EI_FIRST_QUEUE_MIN * 60000;               // EI eilė dar trumpesnė už valandą – gaminami tik EI
    if (eiBlock) { const st = units.filter(([u]) => u === 't5'); units.length = 0; st.forEach(x => units.push(x)); }
    let pick = null;
    if (ahead > 0) {
      const short = units.filter(([uu]) => (qEnd[UNITS_R[uu].g] || 0) - now < ahead * 60000);
      if (short.length) { const minG = Math.min(...short.map(([uu]) => qEnd[UNITS_R[uu].g] || 0)); pick = pickBalanced(short.filter(([uu]) => (qEnd[UNITS_R[uu].g] || 0) === minG), spent); }
    }
    const [u, target] = pick || pickBalanced(units, spent);
    if (!u) return false;
    vset('trainSpent', spent);
    const war = !GM_getValue('buildOn', true);                            // karo režimas – treniruoti dažnai ir beveik viskuo
    vset('trainNext', Date.now() + rand(...(war ? [4, 8] : CUSTOM_EVERY)) * 60000);
    jset('trainPlan', { unit: u, label: UNITS_R[u].n, share: war ? 0.9 : CUSTOM_SHARE, max: war ? 300 : CUSTOM_MAX_BATCH, target, ahead, ...(eiFirst ? { eiFirst: true } : {}) });
    if (eiFirst) log(`EI pirma: Arklidės eilė ${Math.round(Math.max(0, eiQ) / 60000)} min. (reikia ≥ ${EI_FIRST_QUEUE_MIN}) → gaminu ${UNITS_R[u].n}`);
    startChore('train', '/build.php?gid=' + UNITS_R[u].g);
    return true;
  }
  // ---- KALVĖ: karių tobulinimas iki tavo nurodytų lygių (lange „Kariai“), žemiausias lygis – pirmiau ----
  const SMITH_EVERY = [20, 40];
  // AUTOMATINIS TOBULINIMAS (kartą per parą): skriptas žino, kiek kokių karių turi kaime (namie + išėję + grįžtantys), ir kelia kalvės lygį tik jei tai apsimoka:
  // vertė = karių sk. × tobulinimo prieaugis (pagal Travian formulę stat + (stat + 300·išlaikymas/7)·(1,007^L − 1)) × vieno kario kaina × svoris
  // turi viršyti kitą lygį kainą. Tai tas pats, kas klausti „ar pigiau būtų prigaminti tiek papildomų karių“ (pas legionierius svoris 1,5 – kelia ir gynybą).
  const SMITH_AUTO_EVERY_H = [22, 26], SMITH_AUTO_RETRY_H = [3, 4], SMITH_AUTO_MARGIN = 1.0, SMITH_AUTO_MAX = 20;
  const SMITH_STAT = { t1: { s: 40, u: 1, w: 1.5 }, t2: { s: 65, u: 1, w: 1 }, t3: { s: 70, u: 1, w: 1 }, t5: { s: 120, u: 3, w: 1 }, t6: { s: 180, u: 4, w: 1 } };   // romėnai: pagrindinė savybė (ataka/gynyba), išlaikymas, svoris
  const smithAuto = () => GM_getValue('smithAuto', true);
  // tobulinimo prieaugis pereinant iš lygio L−1 į L (santykinis)
  const smithGain = (st, L) => { const f = x => st.s + (st.s + 300 * st.u / 7) * (Math.pow(1.007, x) - 1); return (f(L) - f(L - 1)) / f(L - 1); };
  function smithValue(u, n, nextLvl, cost) {
    const st = SMITH_STAT[u], uc = UCOST[u]; if (!st || !uc || !(n > 0)) return null;
    const val = n * smithGain(st, nextLvl) * uc.reduce((a, b) => a + b, 0) * st.w;
    return { val, cost, ratio: val / (cost || 1), worth: val >= cost * SMITH_AUTO_MARGIN };
  }
  function smithChore() {
    if (((vget('blv', {}) || {})[13] || 0) < 1) return false;
    const want = smithWant();                                              // v22.37: + DEF legionieriai iki DEF_SMITH_T1
    const sLv = (vget('blv', {}) || {})[13] || 0;                          // v22.37: kalvė neleidžia aukščiau savo lygio – tada neiname veltui
    const manual = Object.values(want).some(v => v > 0) && Date.now() >= (vget('smithNext', 0) || 0) && !(vget('smithLv', null) && !Object.entries(want).some(([u, l]) => Math.min(l, sLv) > ((vget('smithLv', null) || {})[u] || 0)));
    const auto = smithAuto() && Date.now() >= (vget('smithAutoNext', 0) || 0);
    if (!manual && !auto) return false;
    if (manual) vset('smithNext', Date.now() + rand(...SMITH_EVERY) * 60000);
    if (auto) { vset('smithAutoNext', Date.now() + 30 * 60000); vset('smithAutoRun', Date.now()); }       // 30 min. apsauga, jei apsilankymas nepavyks; tikras laikas – onSmith gale
    startChore('smith', '/build.php?gid=13');
    return true;
  }
  async function onSmith() {
    GM_setValue('chore', '');
    await sleep(rand(2500, 5000));
    const want = smithWant(), cur = {};
    const rows = [...document.querySelectorAll('.researches .research, .build_details .research')].map(r => {
      const img = r.querySelector('img.unit'), um = img && String(img.className).match(/\bu(\d+)\b/);
      const m = clean((r.querySelector('.level') || {}).textContent || '').match(/(\d+)(?:\s*\+\s*(\d+))?/);
      const btn = [...r.querySelectorAll('button')].find(b => /green/.test(b.className) && !b.disabled && !/gold|disabled|exchange/.test(b.className));
      const cost = [...r.querySelectorAll('.resourceWrapper .value')].slice(0, 4).map(e => parseInt(clean(e.textContent).replace(/\D/g, ''), 10) || 0);
      const yra = parseInt((clean(r.textContent).match(/Yra:\s*(\d+)/i) || [])[1] || '0', 10);
      return um ? { u: 't' + (((+um[1] - 1) % 10) + 1), lvl: m ? +m[1] + (+m[2] || 0) : 0, btn, cost: cost.length === 4 ? cost.reduce((a, b) => a + b, 0) : 0, costA: cost.length === 4 ? cost : null, yra } : null;
    }).filter(Boolean);
    rows.forEach(x => { cur[x.u] = x.lvl; }); vset('smithLv', cur);
    const maxL = parseInt((clean(document.body.innerText).match(/iki (\d+) lygio/i) || [])[1] || '0', 10);   // „Tobulinkite karius iki 7 lygio“ (kalvės lygis)
    const cand = rows.filter(x => (want[x.u] || 0) > x.lvl && (!maxL || x.lvl < maxL)).sort((a, b) => a.lvl - b.lvl);
    const autoRun = Date.now() - (vget('smithAutoRun', 0) || 0) < 10 * 60000;
    const c = cand.find(x => x.btn);
    { const w = cand.find(x => x.u === 't1' && !x.btn && x.costA); vset('smithCost', !c && w ? { c: w.costA, ts: Date.now() } : null); }   // v22.37: DEF kariai palieka kalvei jos kainą
    if (c) {                                                                 // RANKA nustatyti lygiai (lange „Kariai“) – pirmesni už automatą
      log(`Kalvė: tobulinu ${(UNITS_R[c.u] || {}).n || c.u} ${c.lvl} → ${c.lvl + 1}`);
      setStatus(`kalvė: ${(UNITS_R[c.u] || {}).n || c.u} → ${c.lvl + 1}`);
      if (autoRun) { vset('smithAutoRun', 0); vset('smithAutoNext', Date.now() + rand(...SMITH_AUTO_RETRY_H) * 3600000); }
      GM_setValue('smithClickTs', Date.now());                            // v22.57: puslapis persikraus – maršrutizatorius grąžins į kaimą
      hClick(c.btn);
      await sleep(rand(2000, 3500));
      GM_setValue('smithClickTs', 0);
      return finishChore();
    }
    if (cand.length) { vset('smithNext', Date.now() + rand(10, 20) * 60000); setStatus(`kalvė: ${cand.map(x => `${(UNITS_R[x.u] || {}).n || x.u} ${x.lvl}→${want[x.u]}`).join(', ')} – dabar negalima (vyksta tobulinimas ar trūksta resursų)`); }
    else if (!autoRun) { setStatus('kalvė: nustatyti lygiai pasiekti' + (maxL ? ` (kalvė leidžia iki ${maxL})` : '')); }
    if (!autoRun) return finishChore();
    // ---- AUTOMATAS: kartą per parą įvertinam kiekvieną kario tipą ----
    vset('smithAutoRun', 0);
    const tc = (jget('troopCnts', {})[DID] || {}), fresh = tc.ts && Date.now() - tc.ts < 6 * 3600000;
    const ev = [];
    for (const x of rows) {
      const st = SMITH_STAT[x.u]; if (!st || !x.cost) continue;
      const n = Math.max(fresh ? ((tc.c || {})[x.u] || 0) : 0, x.yra || 0);
      const nl = x.lvl + 1; if (nl > SMITH_AUTO_MAX) continue;
      const v = smithValue(x.u, n, nl, x.cost); if (!v) continue;
      ev.push({ ...x, n, nl, ...v, capped: !!maxL && x.lvl >= maxL });
    }
    log('Kalvė (auto): ' + (ev.length ? ev.map(e => `${(UNITS_R[e.u] || {}).n || e.u} ${e.n} vnt. ${e.lvl}→${e.nl}: kaina ${e.cost}, vertė ~${Math.round(e.val)}${e.capped ? ' (kalvė per žema)' : e.worth ? ' ✓' : ' ✗'}`).join(' | ') : 'karių, kuriems verta tobulinti, nėra') + (fresh ? '' : ' | (karių skaičius pagal kalvės „Yra“ – suvestinė sena)'));
    const ok = ev.filter(e => e.worth && !e.capped).sort((a, b) => b.ratio - a.ratio);
    if (!ok.length) { vset('smithAutoNext', Date.now() + rand(...SMITH_AUTO_EVERY_H) * 3600000); setStatus('kalvė (auto): dabar nieko nereikia tobulinti'); return finishChore(); }
    const pick = ok.find(e => e.btn);
    if (!pick) { vset('smithAutoNext', Date.now() + rand(...SMITH_AUTO_RETRY_H) * 3600000); setStatus(`kalvė (auto): verta ${(UNITS_R[ok[0].u] || {}).n || ok[0].u} → ${ok[0].nl}, bet dabar negalima (trūksta resursų ar vyksta tobulinimas)`); return finishChore(); }
    log(`Kalvė (auto): tobulinu ${(UNITS_R[pick.u] || {}).n || pick.u} ${pick.lvl} → ${pick.nl} (${pick.n} vnt., vertė ~${Math.round(pick.val)} > kaina ${pick.cost})`);
    setStatus(`kalvė (auto): ${(UNITS_R[pick.u] || {}).n || pick.u} → ${pick.nl}`);
    vset('smithAutoNext', Date.now() + rand(...SMITH_AUTO_EVERY_H) * 3600000);
    hClick(pick.btn);
    await sleep(rand(2000, 3500));
    finishChore();
  }
  function showTrainPanel() {
    const old = document.getElementById('abTrain'); if (old) { old.remove(); return; }
    const vil = [...document.querySelectorAll('#sidebarBoxVillageList .listEntry.village')].map(e => ({ did: e.getAttribute('data-did'), name: clean((e.querySelector('.name') || {}).textContent || '').trim() })).filter(v => v.did);
    let cur = DID;
    const box = document.createElement('div');
    box.id = 'abTrain';
    box.style.cssText = 'position:fixed;top:60px;left:50%;transform:translateX(-50%);z-index:100000;background:#f6fff4;color:#222;border:2px solid #686;border-radius:8px;padding:10px;max-height:calc(100vh - 80px);box-sizing:border-box;overflow-y:auto;font:12px sans-serif;box-shadow:0 4px 20px rgba(0,0,0,.4);min-width:380px';
    const render = () => {
      const tc = trainCfgFor(cur), cnt = (jget('troopCnts', {})[cur] || {}), on = GM_getValue('trainOn', true);
      box.innerHTML = `<div style="position:sticky;top:-10px;z-index:2;background:#f6fff4;padding:4px 0;display:flex;justify-content:space-between;align-items:center;margin-bottom:6px"><b>Karių gamyba</b><button id="abTrX" style="border:0;background:#686;color:#fff;border-radius:4px;padding:2px 8px;cursor:pointer">✕</button></div>
        <div style="margin-bottom:6px"><button id="abTrAll" style="border:0;border-radius:4px;padding:3px 8px;color:#fff;cursor:pointer;background:${on ? '#686' : '#a44'}">Visi kaimai: ${on ? 'ĮJUNGTA' : 'IŠJUNGTA'}</button></div>
        <div style="margin-bottom:6px">Kaimas: <select data-rmlive="1" id="abTrV">${vil.map(v => `<option value="${v.did}"${v.did === cur ? ' selected' : ''}>${v.name} (${roleOf(v.did)})</option>`).join('')}</select></div>
        <div style="margin-bottom:6px">${[['auto', 'AUTO (skripto logika)'], ['off', 'IŠJUNGTA'], ['custom', 'PASIRINKTA']].map(([m, t]) => `<label style="margin-right:10px"><input type="radio" name="abTrM" value="${m}"${tc.mode === m ? ' checked' : ''}> ${t}</label>`).join('')}</div>
        <table id="abTrU" style="border-collapse:collapse;width:100%;${tc.mode === 'custom' ? '' : 'opacity:.4'}"><tr style="background:#dfeedd"><th style="text-align:left;padding:3px">Karys</th><th>Turi${cnt.ts ? ' (' + hhmm(cnt.ts) + ')' : ''}</th><th>Iki kiek (0 – negaminti)</th></tr>
        ${Object.entries(UNITS_R).map(([u, d]) => `<tr style="border-top:1px solid #cdc"><td style="padding:3px">${d.n}</td><td style="text-align:center">${cnt.c && cnt.c[u] != null ? cnt.c[u] : '–'}</td><td style="text-align:center"><input data-u="${u}" type="number" min="0" step="10" value="${(tc.units || {})[u] || 0}" style="width:70px"></td></tr>`).join('')}</table>
        <div style="margin:8px 0 3px"><b>Kalvė</b> <span style="color:#555">– tobulinti karius iki lygio (0 – netobulinti; ne aukščiau už kalvės lygį)</span></div>
        <table id="abTrK" style="border-collapse:collapse;width:100%"><tr style="background:#dfeedd"><th style="text-align:left;padding:3px">Karys</th><th>Dabar</th><th>Iki lygio</th></tr>
        ${(() => { const sl = GM_getValue('smithLv@' + cur, null) || {}; return Object.entries(UNITS_R).map(([u, d]) => `<tr style="border-top:1px solid #cdc"><td style="padding:3px">${d.n}</td><td style="text-align:center">${sl[u] != null ? sl[u] : '–'}</td><td style="text-align:center"><input data-k="${u}" type="number" min="0" max="20" value="${(tc.smith || {})[u] || 0}" style="width:50px"></td></tr>`).join(''); })()}</table>
        ${(() => {
          const all = jget('troopCnts', {}), names = { ...Object.fromEntries(Object.entries(UNITS_R).map(([u, d]) => [u, d.n])), t9: 'Senatorius', t10: 'Kolonistas' };
          const cols = vil.filter(v => all[v.did]);
          if (!cols.length) return '<div style="color:#555;margin:6px 0">Karių suvestinė atsiras, kai skriptas apeis kaimus (~15 min.).</div>';
          const rows = Object.keys(names).filter(u => cols.some(v => (all[v.did].c || {})[u]));
          const tot = u => cols.reduce((a, v) => a + ((all[v.did].c || {})[u] || 0), 0);
          return `<div style="margin:8px 0 3px"><b>Visi kariai</b> <span style="color:#555">(namie + išėję + grįžtantys)</span></div>
          <table style="border-collapse:collapse;width:100%"><tr style="background:#dfeedd"><th style="text-align:left;padding:3px">Karys</th>${cols.map(v => `<th>${v.name}<br><span style="font-weight:normal;color:#666">${hhmm(all[v.did].ts)}</span></th>`).join('')}<th>Iš viso</th></tr>
          ${rows.length ? rows.map(u => `<tr style="border-top:1px solid #cdc"><td style="padding:3px">${names[u]}</td>${cols.map(v => `<td style="text-align:center">${(all[v.did].c || {})[u] || 0}</td>`).join('')}<td style="text-align:center;font-weight:bold">${tot(u)}</td></tr>`).join('') : `<tr><td colspan="${cols.length + 2}" style="padding:3px;color:#555">karių nėra</td></tr>`}${rows.length ? `<tr style="border-top:2px solid #686;font-weight:bold"><td style="padding:3px">Viso karių</td>${cols.map(v => `<td style="text-align:center">${Object.keys(UNITS_R).reduce((a, u) => a + ((all[v.did].c || {})[u] || 0), 0)}</td>`).join('')}<td style="text-align:center">${Object.keys(UNITS_R).reduce((a, u) => a + tot(u), 0)}</td></tr>` : ''}</table>${lossHtml(names)}`;
        })()}
        <div style="color:#555;margin:6px 0">„Turi“ – visi šio kaimo kariai (namie ir išėję), atnaujinama kai skriptas treniruoja. Vienu kartu – iki ${Math.round(CUSTOM_SHARE * 100)} % atsargų, tikrinama kas ${CUSTOM_EVERY[0]}–${CUSTOM_EVERY[1]} min. Grūdų balansas netikrinamas. Įsikūrėjai ir gelbėjimas nuo puolimo veikia visada.</div>
        <div style="margin:6px 0">Eilė į priekį (PASIRINKTA): ne mažiau kaip <input id="abTrAh" type="number" min="0" max="600" value="${+tc.ahead || 0}" style="width:50px"> min. karių kiekviename pastate (0 – išjungta)</div>
        <div style="margin:6px 0"><b>Perteklius → kariai</b> <span style="color:#555">(visi kaimai; kai sandėlis pilnėja – gaminami tik šie, nepaisant „iki kiek“ ir eilės ilgio)</span><br>
          ${Object.entries(UNITS_R).map(([u, d]) => `<label style="margin-right:8px;white-space:nowrap"><input type="checkbox" data-o="${u}"${ovfUnits().includes(u) ? ' checked' : ''}> ${d.n}</label>`).join('')}</div>
        <div style="position:sticky;bottom:-10px;z-index:2;background:#f6fff4;padding:6px 0;border-top:1px solid #cdc"><button id="abTrS" style="border:0;background:#686;color:#fff;border-radius:4px;padding:4px 12px;cursor:pointer;font-weight:bold">Išsaugoti</button> <span id="abTrOk" style="color:#383"></span></div>`;
      box.querySelector('#abTrX').onclick = () => box.remove();
      box.querySelector('#abTrAll').onclick = () => { GM_setValue('trainOn', !GM_getValue('trainOn', true)); render(); };
      box.querySelector('#abTrV').onchange = e => { cur = e.target.value; render(); };
      box.querySelectorAll('input[name=abTrM]').forEach(r => r.onchange = () => { box.querySelector('#abTrU').style.opacity = r.value === 'custom' && r.checked ? '1' : '.4'; });
      box.querySelector('#abTrS').onclick = () => {
        const mode = (box.querySelector('input[name=abTrM]:checked') || {}).value || 'auto';
        const units = {}; box.querySelectorAll('#abTrU input[data-u]').forEach(i => { const v = Math.max(0, parseInt(i.value, 10) || 0); if (v) units[i.dataset.u] = v; });
        const ahead = Math.max(0, Math.min(600, parseInt((box.querySelector('#abTrAh') || {}).value, 10) || 0));
        const smith = {}; box.querySelectorAll('#abTrK input[data-k]').forEach(i => { const v = Math.max(0, Math.min(20, parseInt(i.value, 10) || 0)); if (v) smith[i.dataset.k] = v; });
        jset('ovfUnits', [...box.querySelectorAll('input[data-o]')].filter(i => i.checked).map(i => i.dataset.o));
        const all = jget('trainCfg', {}); all[cur] = { mode, units, ahead, smith }; jset('trainCfg', all); GM_setValue('smithNext@' + cur, 0);
        GM_setValue('trainNext@' + cur, 0); GM_setValue('trainFull@' + cur, {});
        box.querySelector('#abTrOk').textContent = 'išsaugota';
      };
    };
    render();
    document.body.appendChild(box);
    ownedTroops(24 * 60, false).then(c => { if (c && document.getElementById('abTrain')) render(); });   // šio kaimo skaičiai – iš paskutinio susibūrimo vietos atidarymo
  }
  // Badas: grūdų gamyba neigiama ir klėtis ištuštės per < STARVE_H val. – naujų karių nedarom (jie tik paspartintų badą; žaidimas pradeda žudyti karius)
  const STARVE_H = CROP_HAMMER_H;      // v21.60: grūdų turi užtekti ≥ 8 val. valgymui (buvo 6) – kitaip kariai negaminami, o kiti kaimai siunčia grūdus (cropFeedChore)
  // GRŪDŲ BALANSAS: „laisvi grūdai“ (stockBarFreeCrop) kartais rodo teigiamą skaičių (pvz. +23), nors lentelėje „Gamyba per val.“ grūdai −542/val.
  // Patikimas – lentelės grūdų eilutė; imama mažesnė iš abiejų reikšmių.
  function cropNet() {
    try {
      const n = [...document.querySelectorAll('#production .num')].map(e => parseInt(e.textContent.replace(/−/g, '-').replace(/[^\d-]/g, ''), 10));
      return n.length >= 4 && !isNaN(n[3]) ? n[3] : null;
    } catch (e) { return null; }
  }
  function cropBalance() {
    const e = document.getElementById('stockBarFreeCrop');
    const fc = e ? parseInt(e.textContent.replace(/−/g, '-').replace(/[^\d-]/g, ''), 10) : NaN;
    const net = cropNet();
    const a = [fc, net].filter(x => x !== null && !isNaN(x));
    return a.length ? Math.min(...a) : null;
  }
  function starveRisk() {
    const fc = cropBalance(); if (fc === null) return false;
    if (!(fc < 0)) return false;
    const crop = num(document.getElementById('l4')), cg = stockInfo().cg || 0;
    // v22.79: reikalavimas ≤ STARVE_CAP klėties – kitaip, kai klėtis mažesnė už 8 val. valgymą (gyvai 08.12: x −27 576/val. × 8 = 220 608 > klėtis 215 100),
    // HAMMER niekada nebegamintų karių (o kiti kaimai grūdų pildo tik iki 90 % klėties)
    return crop < Math.min(-fc * STARVE_H, cg > 0 ? STARVE_CAP * cg : Infinity);
  }
  // ---- v22.79: VISOS SĄSKAITOS GRŪDŲ BALANSAS. Kaimo balansas ≥ 0 neužtenka: HAMMER minusą (−27 tūkst./val.) dengia kitų kaimų perteklius. Jei kiti kaimai
  // jį suvalgytų savo kariais, HAMMER kariai badautų. Todėl kiekvienas užsakymas ribojamas taip, kad visų kaimų balansų suma (įskaitant karius, kurie dar
  // eilėse – jie pradės valgyti, kai bus išmokyti) liktų ≥ ACC_CROP_RES/val. Duomenys – iš kaimų aplankymų (≤ ACC_CROP_FRESH_H val. senumo).
  const ACC_CROP_CAP = false;            // v22.84: IŠJUNGTA vartotojo prašymu – kariai gaminami nepaisant visos sąskaitos grūdų minuso (grūdai – iš plėšimų ir kitų kaimų)
  const ACC_CROP_RES = 500, ACC_CROP_FRESH_H = 4, STARVE_CAP = 0.85;
  const UPK = { t1: 1, t2: 1, t3: 1, t4: 2, t5: 3, t6: 4, t7: 3, t8: 6, t9: 5, t10: 1 };
  function qUpkPending(did) {                                              // dar neišmokytų (eilėje) karių būsimas valgymas /val.
    const now = Date.now(), m = jget('qUpk', {}) || {};
    return (did ? [String(did)] : Object.keys(m)).reduce((a, d) => a + (m[d] || []).reduce((b, e) => b + (e.e <= now ? 0 : e.u * Math.min(1, (e.e - Math.max(now, e.s)) / Math.max(1, e.e - e.s))), 0), 0);
  }
  function qUpkAdd(u, s, e) {
    const now = Date.now(), m = jget('qUpk', {}) || {}, d = String(DID);
    m[d] = (m[d] || []).filter(x => x.e > now).concat([{ u, s, e }]).slice(-40); jset('qUpk', m);
  }
  function accCrop() {                                                     // {net, eff, known, all} arba null
    const vs = allVillages(), st = jget('villStock', {}) || {}, now = Date.now();
    if (!vs.length) return null;
    let net = 0, known = 0;
    for (const v of vs) {
      let x = null;
      if (String(v) === String(DID)) x = cropNet();
      if (x === null) { const t = st[String(v)]; if (t && t.prod && t.prod.length >= 4 && now - t.ts <= ACC_CROP_FRESH_H * 3600000) x = t.prod[3]; }
      if (x !== null && !isNaN(x)) { net += x; known++; }
    }
    if (known < Math.max(1, Math.ceil(0.75 * vs.length))) return null;    // per mažai duomenų – neribojam (kaimo saugikliai lieka)
    // eilėse esantys kariai: jų valgymas į balansą dar neįskaičiuotas
    return { net, eff: Math.round(net - qUpkPending()), known, all: vs.length };
  }
  // ---- v22.26: AVARINIS REŽIMAS – vienas žingsnis šiame kaime (kviečiamas iš onDorf1 vietoje statybų) ----
  function emergTrain() {
    if (!GM_getValue('trainOn', true)) return false;
    if ((jget('trainCfg', {})[DID] || {}).mode === 'off') return false;  // šiame kaime kariai išjungti RANKA – gerbiam
    if (starveRisk()) { setStatus('AVARINIS: grūdų balansas neigiamas – kariai negaminami'); return false; }
    if (ROLE === 'RESOURCE') {                                             // DEF kaimas: gynėjai (legionieriai) iš visų resursų; jei ranka PASIRINKTA – pirma tai
      const tc = trainCfgFor(DID);
      if (tc.mode === 'custom') { vset('trainNext', 0); if (trainCustom(tc)) return true; }
      if (!(((vget('blv', {}) || {})[19] || 0) >= 1)) return false;
      jset('trainPlan', { unit: 't1', label: 'legionierių', share: 1, max: NIGHT_ARMY_MAX, qMaxH: TRAIN_Q_MAX_H });   // v22.38: eilė ne ilgesnė kaip TRAIN_Q_MAX_H val.
      startChore('train', '/build.php?gid=19');
      return true;
    }
    vset('trainNext', 0);
    return trainChore();                                                   // HAMMER / OFF: įprasta karių logika, bet iš visų resursų (naNow)
  }
  function emergSend() {
    if (ROLE === 'HAMMER' || mktNoSend() || hammerQFull()) return false;   // v22.56: HAMMER eilės pilnos – likutis lieka čia kariams
    const vs = ownVillageList(), hd = (supplyHammer() || {}).did, tv = hd && vs.find(v => v.did === hd);   // v22.74
    if (!tv || tv.x === null) return false;
    if (attackSoon(String(hd), 60)) { setStatus(`AVARINIS: „${tv.name}“ puolamas – resursų ten nesiunčiu`); return false; }
    const room = destRoom(hd, EMERG_HAMMER_FILL, 60);
    if (!room) { setStatus(`AVARINIS: „${tv.name}“ sandėlio duomenys seni – siųsiu, kai jį aplankysiu`); return false; }
    const st = stockInfo(); if (!st.cw || !st.cg) return false;
    const fcW = cropBalance(), keep = [0, 1, 2, 3].map(k => Math.ceil(EMERG_KEEP * (k < 3 ? st.cw : st.cg)) + (k === 3 && fcW !== null && fcW < 0 ? Math.ceil(-fcW * 6) : 0));   // grūdų – ir 6 val. neigiamam balansui
    const send = [0, 1, 2, 3].map(k => Math.max(0, Math.min(room[k], Math.floor(st.have[k] - keep[k]))));
    if (send.reduce((a, b) => a + b, 0) < SUPPLY_MIN) {
      const fullK = [0, 1, 2, 3].filter(k => room[k] <= 0 && st.have[k] - keep[k] > 0);
      if (fullK.length) setStatus(`AVARINIS: HAMMER sandėlis pilnas (${fullK.map(k => ['mediena', 'molis', 'geležis', 'grūdai'][k]).join(', ')}) – tų nesiunčiu`);
      return false;
    }
    log(`AVARINIS: likutis po karių ${send.join('/')} → HAMMER „${tv.name}“`);
    setStatus(`AVARINIS: likutis → „${tv.name}“`);
    jset('supplyPlan', { did: String(hd), x: tv.x, y: tv.y, send: send.slice(0, 3), crop: send[3], route: true });
    startChore('supply', '/build.php?gid=17&t=5');
    return true;
  }
  function emergStep() {
    noteStock();                                                           // HAMMER sandėlio būklė kitiems kaimams (kiek priims)
    const now = Date.now(), wHold = waveHold();
    if (now >= (vget('emTrainNext', 0) || 0)) {                            // kariai – kas 10–30 min. kiekviename kaime
      vset('emTrainNext', now + rand(...EMERG_TRAIN_EVERY) * 60000); vset('emSendOk', 1);
      if (emergTrain()) return true;
    }
    if (vget('emSendOk', 0)) { vset('emSendOk', 0); if (emergSend()) return true; }   // po karių – likutis į HAMMER
    reportsChore();                                                        // reidų ataskaitos (be naršymo) – reidams reikia
    if (visitChore()) return true;
    const RR = [
      () => !wHold && raidChore(),
      () => !wHold && vlChore(),                                              // v22.48: avariniame režime – ir fermų sąrašas „Kaimai“ (anksčiau praleistas)
      () => !wHold && (goldOn() ? farmListChore() : emptyOasisChore()),
      () => !wHold && goldOn() && eiIdleOasisChore(),
      () => !wHold && legArmyChore(),
      () => !wHold && oasisTurn() && oasisChore(),
    ];
    const st = (GM_getValue('emRR', 0) || 0) % RR.length;
    for (let i = 0; i < RR.length; i++) { const j = (st + i) % RR.length; if (RR[j]()) { GM_setValue('emRR', j + 1); return true; } }
    return false;
  }
  // ---- v22.78: PRIEŠ NAKTIES PAUZĘ – visuose kaimuose kariai iš VISŲ resursų (kad per naktį resursai nestovėtų / nebūtų išplėšti).
  // Likus ≤ PRENIGHT_H val. iki pauzės: ratas per visus kaimus su Kareivinėmis; kiekviename – kariai, kol įperkamas bent 1 legionierius (iki PRENIGHT_REPEAT
  // užsakymų); HAMMER – įprasta karių logika iš visų resursų, jo eilės riba pakeliama nakties trukme. Pauzė palaukia, kol ratas baigtas (ne ilgiau kaip PRENIGHT_GRACE_H).
  // DEF kaime po karių grūdų balansas lieka ≥ 0 (kad per naktį nebadautų). Rankiniu IŠJUNGTA karių nustatymas gerbiamas. Meniu jungiklis „Prieš naktį…“.
  const PRENIGHT_H = 0.75, PRENIGHT_GRACE_H = 0.5, PRENIGHT_REPEAT = 3;
  const preNightOn = () => GM_getValue('preNightOn', true) !== false;
  const preNightSt = () => jget('preNight', null);
  const preNightNow = () => { const p = preNightSt(); return !!(p && !p.fin && Date.now() - p.ts < (PRENIGHT_H + PRENIGHT_GRACE_H + 0.25) * 3600000); };
  const preNightExtraH = () => { try { const w = pauseWindow(); return Math.max(0, Math.min(9, (w.to || 0) - (w.from || 0))); } catch (e) { return 7; } };
  function preNightStart() {
    if (!NIGHT_PAUSE || !preNightOn() || emergOn() || preNightNow()) return false;
    const p = preNightSt(); if (p && Date.now() - p.ts < 12 * 3600000) return false;   // šiandien jau buvo
    let w; try { w = pauseWindow(); } catch (e) { return false; } if (w.short) return false;
    const h = nowHour(), toStart = hoursToPauseStart(), justStarted = h >= w.from && h < w.from + PRENIGHT_GRACE_H;
    if (!(toStart > 0 && toStart <= PRENIGHT_H) && !justStarted) return false;
    jset('preNight', { ts: Date.now(), done: [], fin: false, cnt: {} });
    actLog(`PRIEŠ NAKTĮ: visuose kaimuose kariai iš visų resursų (pauzė ~${hhmm(Date.now() + Math.max(0, toStart) * 3600000)})`, 'b');
    return true;
  }
  function preNightStep() {
    preNightStart();
    if (!preNightNow()) return false;
    const p = preNightSt(), me = String(DID), lv = vget('blv', {}) || {};
    if (!p.done.includes(me)) {
      const cnt = (p.cnt || {})[me] || 0, st = stockInfo(), leg = [120, 100, 150, 30], canMore = leg.every((c, k) => st.have[k] >= c);
      const off = (jget('trainCfg', {})[DID] || {}).mode === 'off';
      if (!off && canMore && cnt < PRENIGHT_REPEAT && (lv[19] || 0) >= 1 && !starveRisk() && attackInMin() >= 30) {
        p.cnt = { ...(p.cnt || {}), [me]: cnt + 1 }; jset('preNight', p);
        vset('trainNext', 0);
        if (MILITARY_ROLES.includes(ROLE)) { if (trainChore()) return true; }
        else {
          if (cnt === 0 && !(p.fed || {})[me]) { vset('cropFeedNext', 0); if (cropFeedChore()) { p.cnt[me] = 0; p.fed = { ...(p.fed || {}), [me]: 1 }; jset('preNight', p); return true; } }   // v22.79: pirma – grūdai HAMMER nakčiai
          jset('trainPlan', { unit: 't1', label: 'legionierių (prieš naktį)', share: 1, max: NIGHT_ARMY_MAX, cropMin: 0, qMaxH: 24 });
          startChore('train', '/build.php?gid=19'); return true;
        }
      }
      p.done.push(me); jset('preNight', p);
      actLog(`PRIEŠ NAKTĮ: ${ownVillageName()} – baigta (liko ${stockInfo().have.join(' / ')})`);
    }
    const left = allVillages().filter(v => !p.done.includes(String(v)) && (((GM_getValue('blv@' + v, {}) || {})[19] || 0) >= 1));
    if (left.length) { setStatus(`prieš naktį – kariai: liko ${left.length} kaim.`); later(rand(...VILLAGE_GAP), () => navTo(`/dorf1.php?newdid=${left[0]}`)); return true; }
    p.fin = true; jset('preNight', p); actLog('PRIEŠ NAKTĮ: visi kaimai – baigta, galima miegoti', 'b');
    return false;
  }
  // v22.11: NAKTIES KARIAI – vienas žingsnis: šiame kaime (HAMMER / OFF) gaminam iš visų resursų, kol dar įperkam bent vieną karį (iki NIGHT_ARMY_REPEAT kartų),
  // tada – kitas toks kaimas; visi padaryti → serija baigta, miegam.
  function nightArmyStep() {
    const w = jget('pauseW', null); if (!w) return false;
    const key = 'naDone_' + w.day, done = jget(key, []) || [], roles = (() => { try { return roleMapGet(); } catch (e) { return {}; } })();
    const vs = allVillages(), targets = vs.filter(v => NIGHT_ARMY_ROLES.includes(roleOf(v)));   // v22.94: per roleOf (OFF + žvalgai = OFF)
    const cntKey = 'naCnt_' + w.day + '_' + DID, cnt = GM_getValue(cntKey, 0) || 0;
    if (targets.includes(String(DID)) && !done.includes(String(DID))) {
      const st = stockInfo(), leg = [120, 100, 150, 30];
      const canMore = leg.every((c, k) => st.have[k] >= c);
      if (canMore && cnt < NIGHT_ARMY_REPEAT && (jget('trainCfg', {})[DID] || {}).mode !== 'off') {
        GM_setValue(cntKey, cnt + 1);
        if (cnt === 0) actLog(`NAKTIES KARIAI: ${ownVillageName()} – visi resursai kariams (${st.have.join(' / ')})`);
        vset('trainNext', 0);
        if (trainChore()) return true;
      }
      done.push(String(DID)); jset(key, done);
      actLog(`NAKTIES KARIAI: ${ownVillageName()} – baigta (liko ${stockInfo().have.join(' / ')})`);
    }
    const next = targets.find(v => !done.includes(v) && v !== String(DID));
    if (next) { setStatus('nakties kariai – einu į kitą karinį kaimą'); later(rand(...VILLAGE_GAP), () => navTo(`/dorf1.php?newdid=${next}`)); return true; }
    return wakeFinish();
  }
  // v22.37: DEF kaime kalvėje legionieriai keliami iki DEF_SMITH_T1 (ne aukščiau už kalvės lygį); ranka nustatyti lygiai – jei didesni, galioja jie
  function smithWant(did = DID) {
    const w = { ...((trainCfgFor(did).smith) || {}) };
    if (roleOf(did) === 'RESOURCE' && DEF_SMITH_T1 > 0) w.t1 = Math.max(w.t1 || 0, DEF_SMITH_T1);
    if (isScoutVil(did)) w.t4 = Math.max(w.t4 || 0, SCOUT_VIL_SMITH);   // v22.94: žvalgų kaimas – žvalgai iki 20
    return w;
  }
  function defSmithDue() {                                                 // ar DEF kaimo kalvė dabar turi ką tobulinti (ir laikas ją aplankyti)
    if (ROLE !== 'RESOURCE' || !(DEF_SMITH_T1 > 0)) return false;
    const sl = (vget('blv', {}) || {})[13] || 0; if (sl < 1) return false;
    const lv = (vget('smithLv', null) || {}).t1;
    if (lv != null && lv >= Math.min(DEF_SMITH_T1, sl)) return false;       // pasiekta (arba kalvė dar per žema)
    // v23.23: kalvė karių NEBESTABDO – resursai netaupomi. Kalvės kaina paliekama tik tada, kai jos tobulinimas jau laukia resursų („keep“ treniruojant)
    return false;
  }
  // v22.33: kiek DEF kaimui dar trūksta gynėjų iki DEF_ARMY_GOAL (0 – negamina: ne DEF, nepastatytas, ranka išjungta / PASIRINKTA, sustabdyta dėl grūdų)
  function defArmyNeed() {
    if (ROLE !== 'RESOURCE') return 0;
    const ts = vget('planDoneTs', 0) || 0; if (!ts || Date.now() - ts > 3 * 3600000) return 0;      // kaimas dar statomas
    const man = (jget('trainCfg', {})[DID] || {}).mode; if (man === 'off' || man === 'custom') return 0;   // ranka nustatytas – gerbiam
    if (!(((vget('blv', {}) || {})[19] || 0) >= 1)) return 0;               // Kareivinių nėra
    if ((vget('defArmyStop', 0) || 0) > Date.now()) return 0;
    const c = (((jget('troopCnts', {}) || {})[DID] || {}).c) || {}, q = vget('defArmyQ', null);
    const qn = q && Date.now() < (q.end || 0) ? (q.n || 0) : 0;              // eilėje dar laukiantys (paskutinis treniravimas)
    if (!(DEF_ARMY_GOAL > 0)) return 1e9;                                    // v22.37: be ribos – gaminama nuolat
    return Math.max(0, DEF_ARMY_GOAL - DEF_UNITS.reduce((a, u) => a + (c[u] || 0), 0) - qn);
  }
  function defArmyTrain() {
    if (!GM_getValue('trainOn', true) || Date.now() < (vget('defArmyNext', 0) || 0)) return false;
    if (settleFocus() || settlerSaving() || myOrders().length) return false;
    // v23.25: PASTATYTAS KAIMAS NEKAUPIA – sandėlyje lieka ≤ BUILT_KEEP (20 %), visa kita – legionieriai (eilė gali būti ilga). HAMMER pirmenybė lieka, kol
    // sandėlis < 40 % (pirkliai spėja vežti); jei vis tiek pilnėja – gaminam patys. Gyvai 12.12: DEF eilė ribota 3 val. (TRAIN_Q_MAX_H), kariauti spėjo tik 4 kaimai iš 16
    const si = stockInfo(), fillHi = si.cw ? Math.max(si.r[0], si.r[1], si.r[2]) : 0;
    if (hammerTakes() && fillHi < BUILT_HAMMER_FIRST) return false;      // v23.24: HAMMER eilės < 20 val. ir jo sandėlis priima – resursai jam (drainChore)
    const need = defArmyNeed(); if (need <= 0) return false;
    if (defSmithDue()) return false;                                       // v22.37: pirma kalvė (legionierių tobulinimas) – kad kariai nesuvalgytų jos resursų
    const cb = cropBalance();
    if (cb !== null && cb < DEF_ARMY_CROP_MIN + 1) { vset('defArmyStop', Date.now() + 3600000); vset('defArmyCropTs', Date.now()); log(`DEF kariai: grūdų balansas ${cb}/val. – daugiau gynėjų neišlaikytų, stabdau 1 val. (perteklius – į HAMMER)`); return false; }
    vset('defArmyNext', Date.now() + rand(...DEF_ARMY_EVERY) * 60000);
    const sc = vget('smithCost', null), lv = (vget('smithLv', null) || {}).t1;
    const keepS = sc && Date.now() - sc.ts < 3 * 3600000 && (lv == null || lv < DEF_SMITH_T1) ? sc.c : null;   // v22.37: kalvei trūksta – jos kainą paliekam
    const k20 = si.cw ? [si.cw, si.cw, si.cw, si.cg].map(c => Math.floor(BUILT_KEEP * c)) : null;
    const keep = k20 ? k20.map((v, i) => Math.max(v, keepS ? keepS[i] || 0 : 0)) : keepS;
    jset('trainPlan', { unit: DEF_ARMY_UNIT, label: 'legionierių (DEF)', share: 1, ...(keep ? { keep } : {}), max: BUILT_TRAIN_MAX, ...(DEF_ARMY_GOAL > 0 ? { target: DEF_ARMY_GOAL, tgtUnits: DEF_UNITS } : {}), cropMin: DEF_ARMY_CROP_MIN, defArmy: true, qMaxH: BUILT_Q_MAX_H });
    setStatus(DEF_ARMY_GOAL > 0 ? `DEF kaimas pastatytas – gaminu gynėjus (trūksta ~${need} iki ${DEF_ARMY_GOAL})` : 'DEF kaimas pastatytas – gaminu legionierius (nuolat)');
    startChore('train', '/build.php?gid=19');
    return true;
  }
  // v23.28: HAMMER PERPILDYMAS → KATAPULTOS. Kareivinių ir Arklidės eilės ≥ 20 val., o sandėlis ≥ 80 % – Dirbtuvėse gaminamos Ugninės katapultos iš visko,
  // kas virš 30 % sandėlio (30 % lieka legionieriams / EI, kai eilės nukris). Gyvai 12.12: x sandėliai pilni, Dirbtuvių eilė tik 1,9 val.
  function hammerOvfCats() {
    if (!GM_getValue('trainOn', true) || ((vget('blv', {}) || {})[21] || 0) < 1 || Date.now() < (vget('catOvfNext', 0) || 0)) return false;
    const si = stockInfo(); if (!si.cw || !si.cg) return false;
    const fill = Math.max(si.r[0], si.r[1], si.r[2]); if (fill < HAMMER_OVF_FILL) return false;
    vset('catOvfNext', Date.now() + rand(...HAMMER_OVF_EVERY) * 60000);
    const keep = [si.cw, si.cw, si.cw, si.cg].map(c => Math.floor(HAMMER_OVF_KEEP * c));
    jset('trainPlan', { unit: 't8', label: 'Ugninių katapultų (perpildymas)', share: 1, keep, max: 1000, qMaxH: HAMMER_OVF_Q_H });
    setStatus(`HAMMER: eilės pilnos, sandėlis ${Math.round(fill * 100)} % – perteklius katapultoms`);
    actLog(`HAMMER perpildytas (${Math.round(fill * 100)} %) – gaminu Ugnines katapultas iš pertekliaus`, 'b');
    startChore('train', '/build.php?gid=21');
    return true;
  }
  function trainChore() {
    if (starveRisk()) { setStatus(`DĖMESIO: grūdų balansas neigiamas, klėtis ištuštės per < ${STARVE_H} val. – kariai negaminami`); return false; }
    if (ROLE === 'HAMMER' && hammerFullOf(String(DID)) && !preNightNow() && hammerOvfCats()) return true;   // v23.28: eilės pilnos ir sandėlis perpildytas – perteklius katapultoms
    if (ROLE === 'HAMMER' && hammerFullOf(String(DID)) && !preNightNow()) { setStatus(`HAMMER: Kareivinių / Arklidės eilės ${(hammerQH() || []).join(' / ')} val. (≥ ${HAMMER_Q_FULL_H}) – nauji kariai neužsakomi, resursai – kitiems kaimams`); return false; }   // v22.56
    const tc = trainCfgFor(DID);
    const naManual = (jget('trainCfg', {})[DID] || {}).mode;                // v22.11: ranka nustatytas režimas šiam kaimui
    if (ROLE === 'RESOURCE' && tc.mode === 'off' && naManual !== 'off' && !nightArmyNow() && !emergOn() && defArmyTrain()) return true;   // v22.33: numatytasis „off“ – pastatytas DEF kaimas vis tiek gamina gynėjus iki tikslo
    if (tc.mode === 'off' && !((nightArmyNow() || emergOn()) && naManual !== 'off')) return false;   // v22.26: ir avarinis režimas   // naktį (nakties kariai) numatytasis „off“ OFF kaime apeinamas; ranka išjungtas – ne
    if (tc.mode === 'custom') return trainCustom(tc);
    if (settleFocus()) return false;                                     // taupom Rezidencijai ir įsikūrėjams
    if (ROLE === 'RESOURCE') return defArmyTrain();                      // v22.33: pastatytas DEF kaimas – gynėjai iki DEF_ARMY_GOAL; kitaip fermose kariai automatiškai negaminami
    if (!MILITARY_ROLES.includes(ROLE)) return false;
    const naNow = nightArmyNow() || emergOn() || preNightNow();         // v22.78: ir prieš naktį                             // v22.26: avarinis – kaip nakties kariai (visi resursai); v22.11: nakties kariai – iš visų resursų, nelaukiant trainNext
    if (!GM_getValue('trainOn', true) || (!naNow && Date.now() < (vget('trainNext', 0) || 0))) return false;
    const pop = villagePop();
    if (pop && pop < TRAIN_START_POP && !naNow) return false;
    const fcEl = document.getElementById('stockBarFreeCrop');
    const fc = fcEl ? parseInt(clean(fcEl.textContent).replace(/[^\d-]/g, ''), 10) : 0;
    if (settlerSaving()) return false;                                    // taupom įsikūrėjams
    vset('trainNext', Date.now() + rand(...(GM_getValue('buildOn', true) ? TRAIN_EVERY : [4, 8])) * 60 * 1000);
    const done = resDone(), lv = vget('blv', {}) || {};
    // žvalgai: namie + išsiųsti mūsų žvalgybai (dar negrįžę); išsiųsti kitur ranka (pvz. pastiprinimui) – nebeskaičiuojami
    const offT = offTrainNow();                                             // v22.82: OFF – gavėjas, kai visi HAMMER pilni
    const allIn = (ROLE === 'HAMMER' && totalPop() >= ALL_IN_POP) || naNow || offT;           // v21.72: pakankamai didelė imperija – hammer gamina iš VISŲ resursų; v22.11: ir nakties kariai
    if (allIn) vset('trainNext', Date.now() + rand(...ALL_IN_EVERY) * 60 * 1000);
    const scoutsHave = homeTroops(RE_LEG) + (SCOUTS_COUNT_OUT ? scoutsOut() : 0);
    if ((lv[20] || 0) >= 1 && done.legati && scoutsHave < SCOUTS_WANT) {
      jset('trainPlan', { unit: 't4', label: 'žvalgų', exact: Math.max(1, SCOUTS_WANT - scoutsHave) });
      startChore('train', '/build.php?gid=20');
    } else if (SCOUT_VIL && (lv[20] || 0) >= 1 && done.legati && Math.max(scoutsHave, ((((jget('troopCnts', {})[DID] || {}).c) || {}).t4) || 0) < SCOUT_VIL_MAX
               && Math.max(0, ((vget('qEnd', {}) || {})[20] || 0) - Date.now()) / 3600000 < hCapH()) {   // v22.94: „OFF + žvalgai“ – Arklidė pirmiausia žvalgams
      const own = Math.max(scoutsHave, ((((jget('troopCnts', {})[DID] || {}).c) || {}).t4) || 0);
      jset('trainPlan', { unit: 't4', label: 'žvalgų (OFF + žvalgai)', share: offT || naNow ? 1 : SCOUT_VIL_SHARE, max: Math.max(1, SCOUT_VIL_MAX - own) });
      startChore('train', '/build.php?gid=20');
    } else if ((lv[20] || 0) >= 1 && done.imperatoris && (EI_TRAIN_ROLES.includes(ROLE) || naNow || offT)) {   // v22.11: naktį ir OFF kaime – EI
      const rush = eiRush();
      if (rush) vset('trainNext', Date.now() + rand(6, 12) * 60 * 1000);        // kepimo metu – dažnai ir daug
      const mix = vget('trainMix', null) || { ei: 0, leg: 0, lastEi: 0 };
      // v22.70: EILIŲ RIBA PASTATUI (HAMMER_Q_FULL_H): gyvai 04.12 – Kareivinių eilė 59 val., Arklidė tuščia (legionieriai suvalgydavo medieną, EI niekad neįpirkdavo).
      // Kareivinės ≥ riba → tik EI (Arklidėje); Arklidė ≥ riba → tik legionieriai; abi ≥ riba → hqfShareChore (resursai kitiems kaimams).
      const qh = g => Math.max(0, ((vget('qEnd', {}) || {})[g] || 0) - Date.now()) / 3600000, capQ = !emergOn();
      const bFull = capQ && qh(19) >= hCapH(), sFull = capQ && qh(20) >= hCapH();
      if (bFull && sFull) { setStatus(`HAMMER: Kareivinių ${Math.round(qh(19))} val. ir Arklidės ${Math.round(qh(20))} val. eilės pilnos`); return false; }
      if (bFull) setStatus(`HAMMER: Kareivinių eilė ${Math.round(qh(19))} val. (≥ ${HAMMER_Q_FULL_H}) – legionierių nebeužsakau, resursai – Imperatoriaus raiteliams`);
      if ((ROLE === 'HAMMER' || offT) && HAMMER_LEG_RATIO > 0 && (lv[19] || 0) >= 1 && !bFull && (sFull || mix.leg < HAMMER_LEG_RATIO * mix.ei)) {   // legionierių per mažai (turi būti 1,5 × EI) – šįkart jie
        jset('trainPlan', { unit: 't1', label: 'legionierių', share: allIn ? 1 : rush ? EI_RUSH_SHARE : EI_TRAIN_SHARE, max: naNow ? NIGHT_ARMY_MAX : allIn ? ALL_IN_MAX : Math.max(10, Math.ceil(HAMMER_LEG_RATIO * (mix.lastEi || 10))), mix: 'leg' });
        startChore('train', '/build.php?gid=19');
      } else {
        jset('trainPlan', { unit: 't5', label: 'Imperatoriaus raitelių', share: allIn ? 1 : rush ? EI_RUSH_SHARE : EI_TRAIN_SHARE, max: naNow ? NIGHT_ARMY_MAX : allIn ? ALL_IN_MAX : rush ? 30 : 10, mix: 'ei' });
        startChore('train', '/build.php?gid=20');
      }
    } else if ((AUTO_LEGIONS || ((naNow || offT) && (lv[19] || 0) >= 1)) && !(QCAP_ROLE && !emergOn() && Math.max(0, ((vget('qEnd', {}) || {})[19] || 0) - Date.now()) / 3600000 >= hCapH())) {   // v22.11; v22.70: Kareivinių eilės riba
      jset('trainPlan', { unit: TRAIN_UNIT, label: 'legionierių', share: naNow ? 1 : TRAIN_SHARE, max: naNow ? NIGHT_ARMY_MAX : TRAIN_MAX_BATCH });
      startChore('train', '/build.php?gid=19');
    } else return false;
    return true;
  }
  // HAMMER: Imperionai (Kareivinės) – nuolat, kai yra resursų (RESURSINIS: nieko – Pretorijonų nebėra)
  function trainOtherRole() {
    if (ROLE !== 'HAMMER' || hammerFullOf(String(DID)) || Math.max(0, ((vget('qEnd', {}) || {})[19] || 0) - Date.now()) / 3600000 >= hCapH()) return false;   // v22.56; v22.70: Kareivinių eilės riba
    if (!GM_getValue('trainOn', true) || Date.now() < (vget('trainNext', 0) || 0)) return false;
    const lv = vget('blv', {}) || {}, done = resDone();
    if (!(lv[19] >= 1)) return false;
    const fcEl = document.getElementById('stockBarFreeCrop');
    const fc = fcEl ? parseInt(clean(fcEl.textContent).replace(/[^\d-]/g, ''), 10) : 0;
    vset('trainNext', Date.now() + rand(...(GM_getValue('buildOn', true) ? TRAIN_EVERY : [4, 8])) * 60 * 1000);
    if (!done.imperian) return false;
    jset('trainPlan', { unit: 't3', label: 'Imperionų', share: HAMMER_SHARE, max: HAMMER_MAX_BATCH });
    startChore('train', '/build.php?gid=19');
    return true;
  }
  async function onTrain() {
    const setV = (el, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
    if (chorePending('trainDone')) {
      GM_setValue('chore', ''); vset('trainTry', 0); await sleep(rand(1500, 3000));
      if (GM_getValue('afterTrain', '') === 'supply') { GM_setValue('afterTrain', ''); return startChoreFast('supply', '/build.php?gid=17&t=5'); }   // gelbėjimas: likutis – į kitą kaimą
      if (GM_getValue('afterTrain', '') === 'npc') { GM_setValue('afterTrain', ''); return startChoreFast('npc', '/build.php?gid=17&t=0'); }          // gelbėjimas: likutis – per NPC į karius
      if (GM_getValue('helmBack', 0) && heroAtHome()) { GM_setValue('helmBackTs', Date.now()); return startChore('helmBack', '/hero/inventory'); }   // v23.13: nuolatinis šalmas atgal
      return finishChore();
    }
    // v22.55: žaidimas PERKRAUNA Kareivinių/Arklidės puslapį kaskart, kai paruošiamas eilės vienetas (HAMMER – kas ~10–40 s). Anksčiau darbas („train“) būdavo
    // išvalomas PRIEŠ 2,5–6 s pauzę – perkrovus puslapį jis dingdavo, kariai nebūdavo užsakomi, o skriptas ~20 min. stovėdavo Kareivinėse (gyvai 02.12: HAMMER
    // kelias valandas negamino ir prisipildė). Dabar darbas paliekamas iki paspaudimo, o jei iki kito vieneto liko < 8 s – laukiam perkrovimo (tada iš naujo).
    const tries = (Date.now() - (vget('trainTryTs', 0) || 0) < 5 * 60000 ? (vget('trainTry', 0) || 0) : 0) + 1;
    vset('trainTry', tries); vset('trainTryTs', Date.now());
    if (tries > 10) { log('Kariai: puslapis perkraunamas per dažnai – 10 bandymų nepavyko, bandysiu vėliau'); vset('trainTry', 0); return finishChore(); }
    GM_setValue('choreTs', Date.now()); GM_setValue('navTs', Date.now());
    const nextU = (() => { const m = clean(document.body.innerText || '').match(/(?:Kitas vienetas bus paruoštas|next unit will be (?:ready|finished) in|Nächste Einheit fertig in)[^\d]*(\d+):(\d\d):(\d\d)/i); return m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : Infinity; })();
    if (nextU < 8) { setStatus(`kariai: kitas vienetas po ${nextU} s – laukiu puslapio perkrovimo`); later(nextU + 12, () => { if (chorePending('train')) location.reload(); }); return; }
    await sleep(Math.min(rand(1200, 3000), Math.max(600, (nextU - 6) * 1000)));
    const plan = jget('trainPlan', null) || { unit: TRAIN_UNIT, label: 'legionierių', share: TRAIN_SHARE, max: TRAIN_MAX_BATCH };
    if (!GM_getValue('buildOn', true) && !plan.dump) { plan.share = Math.max(plan.share || 0, 0.9); plan.max = Math.max(plan.max || 0, 300); }   // karo režimas – resursai kariams
    if (plan.unit === 't10') {                                            // rezidencija: kiek įsikūrėjų jau yra
      const t = clean(document.body.innerText).replace(/\s+/g, ' ');
      const pm = t.match(/(?:Settler|Kolonist\S*)\s*(?:Lygis\s*\d+\s*)?\((?:present|turim\S*|Yra)?:?\s*(\d+)\)/i);   // kaip Arklidėje: „Imperatoriaus raitelis Lygis 0 (Yra: 0)“              // lietuviško užrašo dar nežinau – jei neatpažinta, skaičiaus neperrašom
      const queued = [...document.querySelectorAll('.under_progress tr, table.under_progress tbody tr, .trainingQueue tr')].filter(r => /Settler|Kolonist/i.test(r.textContent)).reduce((a, r) => a + (parseInt(clean(r.textContent).replace(/[^\d ]/g, ' ').trim().split(/\s+/)[0], 10) || 1), 0);
      if (pm) stSet({ ...stGet(), have: +pm[1] + queued });
      // v23.22: „Reikalinga plėtros vieta“ – šio kaimo plėtros vietos užimtos (pvz. kaimą įkūrei pats jo kolonistais). Gyvai: P laukė 36 val. kolonistų, kurių negalėjo treniruoti
      if (/Kolonist[^]{0,200}?Reikalinga plėtros vieta|Settler[^]{0,200}?expansion slot/i.test(t) && !document.querySelector('input[name="t10"]')) {
        vset('expFree', 0); vset('expFreeTs', Date.now());
        const es = expSt();
        if (es.prod === String(DID) && (es.phase === 'prep' || es.phase === 'send') && (stGet().have || 0) < 3) {
          expSet({ phase: 'wait', bad: es.bad || {}, prodBad: es.prodBad || {} });
          log(`Auto kaimų įkūrimas: „${es.prodName || DID}“ neturi laisvos plėtros vietos (žaidimas: „Reikalinga plėtros vieta“) – renkuosi kitą kaimą`);
          actLog(`Auto kaimų įkūrimas: ${es.prodName || DID} – nėra laisvos plėtros vietos, renkuosi kitą kaimą`, 'w');
        }
        return finishChore();
      }
      const haveS = stGet().have || 0;
      if (haveS >= 3) { setStatus(`įsikūrėjų jau ${haveS}/3`); return finishChore(); }
    }
    const inp = document.querySelector(`input[name=${plan.unit}]`);
    const btn = document.querySelector('button.startTraining');
    if (!inp || !btn) {
      if (plan.target || plan.ovf) { const f = vget('trainFull', {}) || {}; f[plan.unit] = Date.now() + (plan.unit === 't5' ? 20 : 120) * 60000; vset('trainFull', f); }   // EI – kas 20 min. tikrinam, ar jau išrasti   // neištirta ar pastato nėra – 2 val. nebandyti
      if (plan.unit === 't10' && expProdHold()) { const st = expSt(), pb = st.prodBad || {}; pb[DID] = Date.now() + 24 * 3600000; vset('expFree', 0); vset('expFreeTs', Date.now()); jset('expSt', { ...st, phase: 'wait', prodBad: pb, ts: Date.now() }); log('Auto kaimų įkūrimas: šiame kaime įkūrėjų treniruoti negalima (plėtros vietos užimtos?) – renkuosi kitą kaimą'); }   // v22.50
      setStatus(`kariai: ${plan.label} forma nerasta (neištirta?)`); return finishChore();
    }
    const det = inp.closest('.details') || inp.parentElement.parentElement;
    const nums = [...det.querySelectorAll('*')].filter(e => e.children.length === 0 && /^[\s\u00a0\u2009\u202f\u202a-\u202e\u200e]*\d[\d\u202a-\u202e\u200e\u00a0\u2009\u202f ,.]*$/.test(e.textContent)).map(e => parseInt(e.textContent.replace(/\D/g, ''), 10) || 0);
    const cost = nums.slice(0, 4);   // v23.06: kainos su tarpais („4 600“) – anksčiau neatpažintos → kolonistai, senatoriai, katapultos nebuvo treniruojami
    if (cost.length < 4 || cost.some(c => !c)) { setStatus('kariai: kainos neperskaičiau – netreniruoju'); return finishChore(); }
    if (plan.unit === 't10') stSet({ ...stGet(), cost });
    const have = [1, 2, 3, 4].map(i => num(document.getElementById('l' + i)));
    const fcEl = document.getElementById('stockBarFreeCrop');
    const fc = fcEl ? parseInt(clean(fcEl.textContent).replace(/[^\d-]/g, ''), 10) : 0;
    let n;
    if (plan.dump) {
      if ((plan.stage || 1) === 2) jset('dumpPending', null);
      // GELBĖJIMAS: kiek įmanoma iš VISŲ resursų, bet grūdų balansas neturi tapti neigiamas (kitaip kariai badautų)
      const upk = { t1: 1, t2: 1, t3: 1, t4: 2, t5: 3, t6: 4 }[plan.unit] || 1;
      n = Math.min(Math.floor(Math.min(...have.map((h, i) => h / cost[i]))), Math.floor(Math.max(0, fc) / upk), DUMP_MAX_UNITS);
      // ar po šio treniravimo dar liks daug virš slėptuvės? (skaičiuojam IŠ ANKSTO – paspaudus puslapis persikrauna)
      const hide = crannyCap();
      const left = have.map((h, i) => h - Math.max(0, n) * cost[i]);
      const over = left.reduce((a, h) => a + Math.max(0, h - hide), 0);
      // likutis virš slėptuvės: PIRMIAUSIA – išsiųsti į kitą savo kaimą (nemokamai, nevalgo grūdų); tik jei kito kaimo nėra – NPC → kariai
      const ov = otherVillage();
      const canSend = over >= DUMP_SEND_MIN && !!ov && !mktNoSend();
      const canNpc = DUMP_NPC && !mktNoTrade() && (plan.stage || 1) === 1 && over >= DUMP_NPC_MIN && (Math.max(0, fc) - Math.max(0, n) * upk) >= upk;
      const needNpc = plan.npcFirst ? canNpc : (!canSend && canNpc);          // HAMMER: pirmiausia NPC (viskas – į karius); kiti: pirmiausia siunčiam, NPC – tik jei siųsti nėra kur
      const needSend = canSend && !needNpc;                                   // likutis po NPC ir antro treniravimo (2 etapas) irgi siunčiamas, jei dar liko virš slėptuvės
      if (needNpc) jset('npcRatio', { cost, plan: { ...plan }, url: PATHN(location.pathname) + LOCS(), fb: canSend });
      if (needSend || (needNpc && canSend)) jset('supplyPlan', { did: ov.did, x: ov.x, y: ov.y, send: left.slice(0, 3).map(h => Math.max(0, Math.floor(h - hide))), crop: Math.max(0, Math.floor(left[3] - hide)), dump: true });   // NPC nepavykus – atsarginis siuntimas
      if (n >= 1) {
        setV(inp, String(n)); await sleep(rand(500, 1000));
        GM_setValue('chore', 'trainDone'); GM_setValue('choreTs', Date.now()); GM_setValue('navTs', Date.now());   // po paspaudimo puslapis persikrauna – NPC / siuntimas pradedamas iš trainDone (anksčiau chore „npc“ startuodavo Kareivinių puslapyje ir „nerasdavo mygtuko“)
        if (needNpc) GM_setValue('afterTrain', 'npc'); else if (needSend) GM_setValue('afterTrain', 'supply');
        qUpkAdd(n * upk, Date.now(), Date.now() + 3600000);
        log(`Gelbėjimas (${plan.stage || 1}): treniruojama ${n} × ${plan.unit}` + (needSend ? `, likutis (~${over}) – į kaimą ${ov.x}|${ov.y}` : needNpc ? `, po to NPC (virš slėptuvės liks ~${over})` : ''));
        setStatus(`PUOLIMAS ARTĖJA – resursai į karius: ${n} ${plan.label}`);
        trainRec(plan.unit, n, cost);
        hClick(btn);
        return;
      }
      if (needSend) return startChoreFast('supply', '/build.php?gid=17&t=5');
      if (needNpc) return startChoreFast('npc', '/build.php?gid=17&t=0');
      setStatus(`gelbėjimas: daugiau karių neišlaikytų (grūdai) – virš slėptuvės liko ~${over}`);
      return finishChore();
    }
    if (plan.exact) n = Math.min(plan.exact, Math.floor(Math.min(...have.map((h, i) => h / cost[i]))));
    else {
      const tr = ((vget('trainRes', null) || {}).r) || [0, 0, 0, 0];
      const hv = plan.keep ? have.map((h, i) => Math.max(0, h - (plan.keep[i] || 0))) : have;   // v22.37: palikti (pvz. kalvės tobulinimui)
      const nShare = Math.min(Math.floor(Math.min(...hv.map((h, i) => (h * plan.share) / cost[i]))), plan.max);
      const nRes = plan.keep ? 0 : Math.min(Math.floor(Math.min(...have.map((h, i) => Math.max(h * plan.share, Math.min(h, tr[i])) / cost[i]))), TRAIN_RES_MAX_BATCH);   // bent rezervas kariams
      n = Math.max(nShare, nRes);
    }
    if (plan.ovf && (plan.hot || []).length) {                             // perpildymas: tik tiek, kad bėgantis resursas nukristų iki OVF_KEEP (kitkas – statyboms)
      const st = stockInfo(), nNeed = Math.max(...plan.hot.map(k => Math.ceil((have[k] - OVF_KEEP * ((k < 3 ? st.cw : st.cg) || 0)) / cost[k])));
      n = Math.min(n, Math.max(0, nNeed));
    }
    // EILĖ Į PRIEKĮ: kiek dabar treniruojama šiame pastate (sekundėmis) ir kiek trunka vienas karys
    const qSec = Math.max(0, ...[...document.querySelectorAll('table.under_progress td.dur .timer, table.under_progress td.dur [value]')].map(e => +e.getAttribute('value') || 0));
    const durEl = det.querySelector('.inlineIcon.duration .value'), unitSec = durEl ? clean(durEl.textContent).split(':').reduce((a, x) => a * 60 + (+x || 0), 0) : 0;
    if (plan.eiFirst && plan.unit === 't5' && qSec >= EI_FIRST_QUEUE_MIN * 60) {      // EI eilė jau ≥ valandos (qEnd buvo pasenęs) – atnaujinam ir netrukus leidžiam kitus karius
      const qE2 = vget('qEnd', {}) || {}; qE2[20] = Date.now() + qSec * 1000; vset('qEnd', qE2);
      vset('trainNext', Date.now() + rand(1, 3) * 60000);
      setStatus(`EI eilė jau ${Math.round(qSec / 60)} min. – dabar galima kiti kariai`); return finishChore();
    }
    if (plan.qMaxH > 0 && unitSec > 0 && !plan.exact) {                   // v22.38: eilė ne ilgesnė kaip qMaxH val. (kas netelpa – lieka siuntimui į HAMMER)
      const nQ = Math.max(0, Math.floor((plan.qMaxH * 3600 - qSec) / unitSec));
      if (nQ < n) { log(`Kareivinių eilė ${Math.round(qSec / 60)} min. (riba ${plan.qMaxH} val., 1 karys ${unitSec} s) → gaminu ${nQ} vietoj ${n}`); n = nQ; if (plan.defArmy) vset('defArmyStop', Date.now() + 60 * 60000); }   // v23.29: eilė pilna – likutis nebelaikomas legionieriams, eina į HAMMER
      if (n < 1) { const qE = vget('qEnd', {}) || {}; qE[19] = Date.now() + qSec * 1000; vset('qEnd', qE); setStatus(`kariai: Kareivinių eilė ${Math.round(qSec / 3600)} val. – pilna, nauji negaminami`); return finishChore(); }
    }
    if (plan.ahead > 0 && unitSec > 0 && !plan.exact) {
      const nFill = Math.ceil((plan.ahead * 60 - qSec) / unitSec);
      if (nFill > n) { const nAll = Math.floor(Math.min(...have.map((h, i) => h / cost[i]))); n = Math.max(n, Math.min(nFill, nAll, 500)); }
      log(`Eilė į priekį: dabar ${Math.round(qSec / 60)} min., reikia ${plan.ahead} min. (1 karys ${unitSec} s) → ${Math.max(0, nFill)} karių, gaminsiu ${n}`);
    }
    // grūdų balanso nebetikrinam – jį tvarko turgus ir statybos (tavo sprendimas)
    if (plan.target) {                                                    // PASIRINKTA: iki nurodyto skaičiaus (namie + išėję + eilėje)
      const tcC = (jget('troopCnts', {}) || {})[DID];
      const own = (await ownedTroops(45)) || (tcC && Date.now() - tcC.ts < 3 * 3600000 ? tcC.c : null);   // susibūrimo vieta neseniai neatidaryta – paskutiniai žinomi skaičiai
      if (!own) { setStatus('kariai: nepavyko suskaičiuoti turimų – palauksiu'); return finishChore(); }
      const have = (plan.tgtUnits || [plan.unit]).reduce((a, u) => a + (own[u] || 0) + queuedOnPage(u), 0), need = plan.target - have;   // v22.33: tgtUnits – keli tipai kartu (DEF: legionieriai + pretorionai)
      if (need <= 0) {
        if (plan.defArmy) { vset('defArmyStop', Date.now() + 30 * 60000); vset('defArmyQ', null); log(`DEF kariai: tikslas pasiektas (${have}/${plan.target})`); }
        else { const f = vget('trainFull', {}) || {}; f[plan.unit] = Date.now() + 30 * 60000; vset('trainFull', f); }
        setStatus(`kariai: ${plan.label} jau ${have}/${plan.target}`); return finishChore();
      }
      n = Math.min(n, need);
      if (plan.defArmy) vset('defArmyHave', { n: have, ts: Date.now() });
    }
    if (plan.cropMin != null) {                                           // v22.33: po treniravimo grūdų balansas turi likti ≥ cropMin/val. (legionierius valgo 1/val.)
      const upk = { t1: 1, t2: 1, t3: 1, t4: 2, t5: 3, t6: 4 }[plan.unit] || 1;
      const cb = cropBalance();
      if (cb !== null) {
        const nC = Math.max(0, Math.floor((cb - plan.cropMin) / upk));
        if (nC < n) { n = nC; if (plan.defArmy) vset('defArmyCropTs', Date.now()); if (plan.defArmy && n < 1) { vset('defArmyStop', Date.now() + 3600000); log(`DEF kariai: grūdų balansas ${cb}/val. – daugiau neišlaikytų, stabdau 1 val.`); } }
      }
    }
    if (plan.eiFirst && plan.unit !== 't5' && UCOST.t5) {                  // kiti kariai: paliekam resursų kitam EI
      const rv = UCOST.t5.map(c => c * EI_RESERVE_N);
      n = Math.min(n, Math.max(0, Math.floor(Math.min(...have.map((h, i) => Math.max(0, h - rv[i]) / cost[i])))));
    }
    // v22.72: GALUTINIS SAUGIKLIS (bet kuris kelias – įprastas, perpildymas, naktis, PASIRINKTA): HAMMER pastato eilė neviršija HAMMER_Q_FULL_H val. (skaičiuojama
    // iš TIKROS eilės šiame puslapyje). Gyvai 05.12: grūdų perpildymas (95 %) kas kelias min. užsakydavo legionierius – Kareivinių eilė išaugo iki 80 val.
    if (QCAP_ROLE && !plan.dump && !plan.exact && !emergOn() && unitSec > 0) {
      const g0 = (UNITS_R[plan.unit] || {}).g || 19, nQ = Math.max(0, Math.floor((hCapH() * 3600 - qSec) / unitSec));
      if (nQ < n) { log(`HAMMER: ${g0 === 20 ? 'Arklidės' : 'Kareivinių'} eilė ${Math.round(qSec / 3600)} val. (riba ${HAMMER_Q_FULL_H}) → gaminu ${nQ} vietoj ${n}`); n = nQ; }
      if (n < 1) { const qE = vget('qEnd', {}) || {}; qE[g0] = Date.now() + qSec * 1000; vset('qEnd', qE); setStatus(`HAMMER: ${g0 === 20 ? 'Arklidės' : 'Kareivinių'} eilė ${Math.round(qSec / 3600)} val. – pilna (riba ${HAMMER_Q_FULL_H} val.)`); return finishChore(); }
    }
    if (ACC_CROP_CAP && !plan.dump && n >= 1) {                           // v22.79: visos sąskaitos grūdų balansas (eilės įskaitytos) turi likti ≥ ACC_CROP_RES
      const ac = accCrop(), upk = UPK[plan.unit] || 1;
      if (ac) { const nA = Math.max(0, Math.floor((ac.eff - ACC_CROP_RES) / upk)); if (nA < n) { log(`GRŪDAI (visi kaimai): balansas ${ac.net}/val., su eilėse esančiais kariais ${ac.eff}/val. → gaminu ${nA} vietoj ${n} ${plan.unit}`); n = nA; } }
    }
    { const qE = vget('qEnd', {}) || {}, g = (UNITS_R[plan.unit] || {}).g; if (g) { qE[g] = Date.now() + (qSec + Math.max(0, n) * unitSec) * 1000; vset('qEnd', qE); } vset('qChk', Date.now() + 5 * 60000); }   // kada šio pastato eilė baigsis
    if (n < 1) {
      if (plan.eiFirst && plan.unit === 't5') vset('trainNext', Date.now() + rand(8, 15) * 60000);   // EI laukia resursų – tikrinam dažniau nei įprastai
      setStatus('kariai: per mažai pertekliaus – palauksiu'); return finishChore();
    }
    if (plan.eiFirst && plan.unit === 't5' && qSec + n * unitSec >= EI_FIRST_QUEUE_MIN * 60) vset('trainNext', Date.now() + rand(1, 3) * 60000);   // EI eilė taps ≥ valandos – kitas ėjimas legionieriams
    if (helmBeforeTrain(plan, n, unitSec)) return;                         // v23.13: pirmiau – treniravimo šalmas
    setV(inp, String(n));
    await sleep(rand(800, 2000));
    GM_setValue('chore', 'trainDone'); GM_setValue('choreTs', Date.now()); GM_setValue('navTs', Date.now());
    log(`Treniruojama: ${n} × ${plan.unit}`);
    if (unitSec > 0) qUpkAdd(n * (UPK[plan.unit] || 1), Date.now() + qSec * 1000, Date.now() + (qSec + n * unitSec) * 1000);   // v22.79: būsimas valgymas
    { const r = vget('trainRes', null); if (r && r.r) { r.r = r.r.map((v, i) => Math.max(0, v - n * cost[i])); vset('trainRes', r); } }   // rezervas sunaudotas
    if (plan.target || plan.ovf) { const sp = vget('trainSpent', {}) || {}; sp[plan.unit] = (sp[plan.unit] || 0) + n * cost.reduce((a, b) => a + b, 0); vset('trainSpent', sp); }   // resursų balansui tarp tipų
    if (plan.unit === 't10') { const st = stGet(); stSet({ ...st, have: (st.have || 0) + n }); }
    if (plan.defArmy) { vset('defArmyQ', { n: queuedOnPage(plan.unit) + n, end: Date.now() + (qSec + n * unitSec) * 1000 + 5 * 60000 }); log(`DEF kariai: +${n} legionierių` + (plan.target ? ` (tikslas ${plan.target})` : ' (nuolat)') + (plan.keep ? ` – kalvei palikta ${plan.keep.join('/')}` : '')); }
    if (plan.mix) { const m = vget('trainMix', null) || { ei: 0, leg: 0, lastEi: 0 }; if (plan.mix === 'ei') { m.ei += n; m.lastEi = n; } else m.leg += n; vset('trainMix', m); }   // HAMMER: EI ir legionierių santykis (legionierių 1,5 × EI)
    setStatus(`treniruojama: ${n} ${plan.label}`);
    trainRec(plan.unit, n, cost);                                          // v23.09: kariai per 24 val.
    hClick(btn);
  }

  // Kai oazės įjungtos ir OASIS_FIRST – į nuotykį tik tada, kai paskutinė oazių paieška nieko nerado (ar hero per silpnas)
  function advAllowed() {
    if (!heroAtHome()) return false;                                      // herojus kelyje – nuotykio „išsiuntimas“ nieko nedaro (anksčiau taip ir prarasdavo eilę)
    if (!oasisTurn() || !raidOasOn() || !heroOasisOk() || GM_getValue('oasisMode', 'on') === 'off') return true;
    // v22.62: oazių paieška seniai nevyko (> 40 min.) – nuotykių nebelaikom (gyvai 03.12: paieška paskutinį kartą 21:37, herojus su 2 nuotykiais stovėjo ~20 val.)
    if (Date.now() - Math.max(GM_getValue('oasisTryTs', 0) || 0, GM_getValue('oasisNoneTs', 0) || 0) > 40 * 60000) return true;
    return Date.now() - (GM_getValue('oasisNoneTs', 0) || 0) < 25 * 60000;
  }

  // Herojaus namų kaimas: šoninėje juostoje herojaus nuoroda („.heroStatus“) veda į jo kaimo Susibūrimo vietą (newdid=…)
  function heroHomeVil() {
    const a = heroAtHome() && document.querySelector('.heroStatus a[href*="newdid="]');
    const m = a && (a.getAttribute('href') || '').match(/newdid=(\d+)/);
    if (m && !GM_getValue('heroHomeApiTs', 0)) { if (GM_getValue('heroHomeDid', '') !== m[1]) log('Herojaus kaimas:', m[1]); GM_setValue('heroHomeDid', m[1]); return m[1]; }
    return String(GM_getValue('heroHomeDid', '') || '');
  }
  function oasisChore() {
    if (!raidOasOn() || !heroOasisOk()) return false;
    { const hv = heroHomeVil(); if (hv ? String(DID) !== hv : ROLE !== offRole()) return false; }   // oazės – tik iš to kaimo, kur gyvena herojus (anksčiau – visada iš 1 kaimo: herojus perkeltas į 1c – nebuvo siunčiamas)
    if (attackInMin() < HOLD_HERO_OASIS_MIN || heroHold()) return false;
    const starved = Date.now() - (GM_getValue('starvedTs', 0) || 0) < 3 * 60000;
    const due = Date.now() >= (GM_getValue('oasisNext', 0) || 0) || (starved && Date.now() - (GM_getValue('oasisLast', 0) || 0) > 3 * 60000);
    if (GM_getValue('oasisMode', 'on') === 'off' || !heroAtHome() || !due) return false;
    GM_setValue('oasisLast', Date.now());
    GM_setValue('oasisNext', Date.now() + rand(...OASIS_EVERY) * 60 * 1000);
    const v = villageXY();
    if (!v) return false;
    GM_setValue('eiHome', homeTroops(RE_EI));                         // kiek Imperatoriaus raitelių gali eiti kartu su herojumi
    jset('infHome', { t3: homeTroops(/(?:Imperion\S*|Imperian\S*)/), t1: defHome() ? 0 : homeTroops(/Legionier\S*|Legionnaire\S*/) });   // pėstininkai „armijai“ (gynėjai – tik jei leidžiama)
    startChore('oasisScan', `/karte.php?x=${v.x}&y=${v.y}`);
    return true;
  }

  // Bendrųjų užduočių atlygiai ir herojaus kuprinės resursai – tik NAUJAUSIAM kaimui (didžiausias kaimo ID), kad jam nereikėtų vežti resursų
  // Kuriam kaimui atiduoti kuprinės resursus ir užduočių atlygius: pasirenkama mygtuku „Kuprinė → …“ (AUTO – naujausias kaimas)
  const heroResDid = () => { const vs = allVillages(), c = GM_getValue('heroResVil', 'auto'); return c !== 'auto' && vs.includes(c) ? c : (BONUS_TO_NEW ? vs[vs.length - 1] : DID); };
  const notNewest = () => { const vs = allVillages(); return vs.length > 1 && DID !== heroResDid(); };
  // DIAGNOSTIKA: kodėl oazių niekas nepuola – ne dažniau kaip kas 25 min. į žurnalą surašom visas kliūtis (skaičiai ir sąlygos tikros, ne spėjimai)
  function oasisWhyLog() {
    try {
      if (!MILITARY_ROLES.includes(ROLE) || Date.now() - (vget('oasisWhyTs', 0) || 0) < 25 * 60000) return;
      vset('oasisWhyTs', Date.now());
      const hv = heroHomeVil(), hero = [], troops = [], hh = heroAtHome(), hp = GM_getValue('heroHealth', 0) || 0, c = hc(), att = attackInMin();
      if (hv ? String(DID) !== hv : ROLE !== offRole()) hero.push(`herojus gyvena kitame kaime (#${hv})`);
      if (GM_getValue('oasisMode', 'on') === 'off') hero.push('oazių mygtukas IŠJUNGTAS');
      if (!hh) hero.push('herojaus nėra namie (išėjo / pats siųstas)');
      if (hp && hp < c.oasisMin) hero.push(`herojaus sveikata ${hp} % < ${c.oasisMin} %`);
      if (heroHold()) hero.push('artėja puolimas (herojus laikomas namie)');
      else if (att < HOLD_HERO_OASIS_MIN) hero.push(`puolimas po ${Math.round(att)} min.`);
      if (!oasisTurn()) hero.push('eilė nuotykiui (herojus pirma į nuotykį)');
      const nx = (GM_getValue('oasisNext', 0) || 0) - Date.now(); if (nx > 0) hero.push(`kitas oazių ratas po ${Math.round(nx / 60000)} min.`);
      if (!hero.length) hero.push('kliūčių nėra – laukiu kitos eilės (RR)');
      const leg = homeTroops(/Legionier|Legionnaire/);
      const need = legSmall();
      if (leg < need && (goldOn() || homeTroops(RE_EI) < EI_MIN_SMALL)) troops.push(`namie legionierių ${leg} < ${need}${goldOn() ? '' : ' ir EI < ' + EI_MIN_SMALL}`);
      if (defHome()) troops.push(underAttack() ? 'puolimas artėja – gynėjai laukia' : 'gynėjai reiduose išjungti');
      const fn = (vget(goldOn() ? 'flNext' : 'eoNext', 0) || 0) - Date.now(); if (fn > 0) troops.push(`kitas sąrašo bandymas po ${Math.round(fn / 60000)} min.`);
      if (att < 30) troops.push(`puolimas po ${Math.round(att)} min.`);
      { const imp = homeTroops(/(?:Imperion\S*|Imperian\S*)/), lg = emptyRaidIdle() ? leg : 0, ln = (vget('legArmyNext', 0) || 0) - Date.now();
        troops.push(`pėstininkų armija: legion.+imp. ${lg + imp}/${LEG_ARMY_MIN}${!emptyRaidIdle() ? ' (legionieriai rezervuoti tuščioms oazėms)' : ''}${ln > 0 ? `, kitas bandymas po ${Math.round(ln / 60000)} min.` : ''}${!raidOasOn() ? ', oazių reidai IŠJUNGTI' : ''}`); }
      if (!troops.length) troops.push('kliūčių nėra – laukiu kitos eilės (RR)');
      log('OAZĖS kodėl nepuola? | herojus:', hero.join('; '), '| kariai (' + (goldOn() ? 'fermų sąrašas' : 'tiesiogiai per Susibūrimo vietą') + '):', troops.join('; '));
    } catch (e) {}
  }
  function maybeChores() { const r = maybeChores0(); if (r) vset('choreAt', Date.now()); if (builtVil(DID) || Date.now() < (vget('choreSess', 0) || 0)) vset('bvStayTs', r ? Date.now() : 0); if (!r) vset('choreSess', 0); return r; }   // v22.66: pastatytame kaime – liekam, kol yra darbų   // kada paskutinį kartą pradėtas šalutinis darbas (statybų pirmumo taisyklei)
  function maybeChores0() {
    noteStock();                                                           // šio kaimo sandėlis – kitiems kaimams (kiek galima atsiųsti)
    const wHold = waveHold();                                              // v21.91: artėja bangos siuntimas – šio kaimo kariai nesiunčiami
    if (wHold && Date.now() - (vget('wHoldLog', 0) || 0) > 30 * 60000) { vset('wHoldLog', Date.now()); actLog('BANGOS: karių rezervas – reidai, oazės ir fermų sąrašai šiame kaime sustabdyti', 'w'); }
    // v22.60: BADO SARGAS – kai mažų / naujų kaimų statybos baigiasi kas kelias minutes, bOverdue() beveik visada „taip“, ir įprasti darbai (nuotykiai, fermų
    // sąrašai, žvalgai, reidai) nebūdavo pasiekiami NIEKUR (gyvai 03.12 14:45–16:10 – nė vieno). Jei įprasti darbai nevyko > CHORE_STARVE_MIN – šiame kaime jie vykdomi.
    const choreStarved = builtVil(DID) || Date.now() < (vget('choreSess', 0) || 0) || Date.now() - (GM_getValue('fullChoreTs', 0) || 0) > CHORE_STARVE_MIN * 60000 || Date.now() - (vget('fullChoreTs', 0) || 0) > CHORE_STARVE_MIN * 60000;   // v22.66: pastatytas kaimas (lankomas kas ~2 val.) – visada visi darbai; kiti – jei JUOSE darbai nevyko > 12 min. (anksčiau tik kariniams – DEF kaimai negamino karių, 03.12)   // v22.62: ir šiam kariniam kaimui atskirai (fermų sąrašai, reidai – tik jame)
    if (FAST_ROUND && !wHold && !choreStarved && ((jget('roundLeft', []) || []).length > 0 || bOverdue())) {      // ratas dar nebaigtas ARBA kitame kaime baigėsi statyba (v21.99) – tik skubūs darbai
      if (ovfChore()) return true;
      if (cropFeedChore()) return true;
      if (bldFeedChore()) return true;                                     // v22.06: statybų rėmimas – kad kaimas nestovėtų be statybų
      return false;
    }
    if (choreStarved && (GM_getValue('fullChoreTs', 0) || 0) && Date.now() - (GM_getValue('starveLogTs', 0) || 0) > 30 * 60000) { GM_setValue('starveLogTs', Date.now()); log(`Darbai (nuotykiai, sąrašai, žvalgai) nevyko > ${CHORE_STARVE_MIN} min. – atlieku juos dabar, statybos kituose kaimuose palauks`); }
    if (!(Date.now() < (vget('choreSess', 0) || 0)) && Date.now() - (vget('fullChoreTs', 0) || 0) > CHORE_STARVE_MIN * 60000) vset('choreSess', Date.now() + CHORE_SESS_MIN * 60000);   // v22.66: darbų „sesija“ šiame kaime – keli darbai iš eilės, ne vienas
    GM_setValue('fullChoreTs', Date.now()); vset('fullChoreTs', Date.now());
    oasisWhyLog();                                                         // diagnostika (kas 25 min.) – ŠIAME kaime, prieš kitus darbus, kad ji tikrai pasirodytų žurnale
    if (ovfChore()) return true;                                           // resursai bėga per kraštus – pirmiausia
    if (cropFeedChore()) return true;                                       // HAMMER grūdų atsarga ≥ 8 val. valgymo (v21.60)
    if (ROLE === 'RESOURCE' && hammerQFull() && Date.now() - (vget('planDoneTs', 0) || 0) < 3 * 3600000 && !myOrders().length && trainChore()) return true;   // v23.24: HAMMER eilės pilnos – pirma legionieriai, tik tada likutis
    if (drainChore()) return true;                                          // pastatytas kaimas – resursai į HAMMER karių gamybai
    // Užduočių burbulas (!) – surinkti atlygį ir netrukus perkelti iš kuprinės į sandėlį
    if (COLLECT_TASKS && questBadge() && Date.now() >= (GM_getValue('questBadgeNext', 0) || 0)) {
      GM_setValue('questBadgeNext', Date.now() + rand(10, 18) * 60 * 1000);
      vset('taskNext', Date.now() + rand(...TASK_EVERY) * 60 * 1000);
      vset('heroResNext', Date.now() + rand(2, 4) * 60 * 1000);
      startChore('tasks', '/tasks?t=village');
      return true;
    }
    // Žvaigždutė – eiti skirstyti taškų (ne dažniau kaip kas ~12 min, kad nesisuktų ratu, jei kas nepavyksta)
    if (HERO_POINTS && heroStar() && Date.now() >= (GM_getValue('starNext', 0) || 0)) {
      GM_setValue('starNext', Date.now() + rand(12, 20) * 60 * 1000);
      startChore('heroAttrs', '/hero/attributes');
      return true;
    }
    { const ob = jget('oasisBefore', null);          // herojus grįžo iš oazės – išmatuoti sveikatos nuostolį
      if (ob && heroAtHome() && Date.now() - ob.ts > 3 * 60000 && Date.now() >= (GM_getValue('oasisMeasNext', 0) || 0)) {
        GM_setValue('oasisMeasNext', Date.now() + rand(4, 8) * 60000);
        startChore('heroAttrs', '/hero/attributes');
        return true;
      } }
    reportsChore();                                   // plėšimų ataskaitos (be naršymo)
    canBuildScan();                                   // ką šiame kaime dar galima statyti (užsakymų langui; be naršymo)
    rankChore();
    friendsChore();                                   // aljansas, sąjungos, paktai – kad jų nepultume (be naršymo)
    statsChore();                                     // pelno suvestinė (be naršymo)
    allyReportsChore();                               // aljanso „Užpuolimai“ – žvalgyba be savo žvalgų
    if (dailyChore()) return true;
    if (prodBonusChore()) return true;
    if (expChore()) return true;                                            // v22.50: auto plėtra
    if (expFeedChore()) return true;                                        // v22.67: kolonistų rėmimas
    if (hqfShareChore()) return true;                                       // v22.56: HAMMER eilės pilnos → resursai artimiausiems kaimams
    if (settlerChore()) return true;
    if (cpChore()) return true;
    if (celebrationChore()) return true;
    if (researchChore()) return true;
    if (helmBackChore()) return true;                // v23.13: treniravimo šalmas liko uždėtas – grąžinam nuolatinį
    if (!wHold && vlChore()) return true;           // Aukso klubo sąrašas „Kaimai“ – saugūs taikiniai vienu paspaudimu
    if (!wHold && vlFastChore()) return true;       // v22.96: „Kaimai greiti“ – turtingi taikiniai kas 30–40 min.
    // Ratu (round-robin): po kiekvieno atlikto darbo kitą kartą pirmenybė – KITAM. Anksčiau žvalgai (raidChore kas 1–3 min.)
    // visada laimėdavo, ir legionierių sąrašas, kariai, turgus, oazės nesulaukdavo eilės (316 legionierių stovėjo namie).
    if (false && visitChore()) return true;                                 // v22.62: perkelta į RR ratą; laukiantys puslapiai (ataskaitos, aljansas…) – atidaryti kaip žmogus
    // NUOTYKIO EILĖ (po 2 puolimų): herojus namie – nuotykis pirmiau už visus kitus darbus (kitaip RR darbai jį nustumdavo)
    if (advDue() && heroAtHome() && attackInMin() >= HOLD_HERO_ADV_MIN && !heroHold() && Date.now() >= (GM_getValue('advDueNext', 0) || 0)) {
      GM_setValue('advDueNext', Date.now() + rand(3, 5) * 60000);
      GM_setValue('advNext', Date.now() + rand(...ADV_EVERY) * 60 * 1000);
      startChore('advCheck', '/hero/adventures');
      return true;
    }
    // v22.62: nuotykiai – PRIEŠ RR ratą (kitaip RR darbai juos nustumdavo; herojus su nuotykiais stovėdavo valandas)
    if (hc().adv && advAllowed() && attackInMin() >= HOLD_HERO_ADV_MIN && !heroHold() && (advBadge() ? Date.now() >= (GM_getValue('advBadgeNext', 0) || 0) : Date.now() >= (GM_getValue('advNext', 0) || 0))) {
      GM_setValue('advBadgeNext', Date.now() + rand(2, 4) * 60 * 1000);
      GM_setValue('advNext', Date.now() + rand(...ADV_EVERY) * 60 * 1000);
      startChore('advCheck', '/hero/adventures');
      return true;
    }
    // v23.23: PASTATYTAS kaimas resursų NETAUPO – kiekvieną apsilankymą pirma juos išnaudoja savo veiklai (DEF – legionieriai), tik tada perteklius kitur.
    // (v23.22: tik kai sandėliai ≥80 %; gyvai K kas apsilankymą veždavo į pilną HAMMER, o HAMMER – atgal į K)
    if (ROLE === 'HAMMER' && hammerFullOf(String(DID)) && !preNightNow()) { try { if (!starveRisk() && hammerOvfCats()) return true; } catch (e) {} }   // v23.28: perpildytas HAMMER – pirma katapultos
    if (ROLE === 'RESOURCE' && Date.now() - (vget('planDoneTs', 0) || 0) < 3 * 3600000 && !myOrders().length) {
      try { if (hammerQFull()) { if (trainChore() || drainChore()) return true; } else { if (drainChore() || trainChore()) return true; } } catch (e) {}   // v23.29: HAMMER pilnas – PIRMA savi kariai, tada likutis į HAMMER
    }
    const RR = [
      ['raid', () => !wHold && raidChore()],
      ['fl', () => !wHold && (goldOn() ? farmListChore() : emptyOasisChore())],
      ['eiIdle', () => !wHold && goldOn() && eiIdleOasisChore()],
      ['legArmy', () => !wHold && legArmyChore()],
      ['popIntel', () => popIntelChore()],                                 // kaimų kortelių žvalgyba (kitų grobis)                                  // legionierių armija į oazes su gyvūnais              // laisvi EI (kol nėra žaidėjų fermų) – tolimesnės oazės
      ['bldFeed', () => bldFeedChore()], ['supply', () => supplyChore()], ['demo', () => demolishChore()], ['trade', () => tradeChore()],
      ['bal', () => balanceChore()], ['train', () => trainChore()], ['smith', () => smithChore()], ['farm', () => farmChore()], ['site', () => siteChore()],
      ['oasis', () => { const r = !wHold && oasisTurn() && oasisChore(); if (r) GM_setValue('oasisTryTs', Date.now()); return r; }],
      ['visit', () => visitChore()],                                       // v22.62: laukiantys puslapiai – RATU su kitais (anksčiau – prieš visus darbus: 36 apsilankymai per 2 val., kiti darbai nesulaukdavo eilės)
    ];
    { const st = (GM_getValue('rrNext', 0) || 0) % RR.length;
      for (let i = 0; i < RR.length; i++) { const j = (st + i) % RR.length; if (RR[j][1]()) { GM_setValue('rrNext', j + 1); return true; } } }
    if (advAdsChore()) return true;                   // herojus nuotykyje – iš anksto reklamos kitam nuotykiui
    // Yra nuotykis (ženkliukas) – patikrinti anksčiau nei pagal įprastą grafiką
    if (hc().adv && advAllowed() && attackInMin() >= HOLD_HERO_ADV_MIN && !heroHold() && advBadge() && Date.now() >= (GM_getValue('advBadgeNext', 0) || 0)) {
      GM_setValue('advBadgeNext', Date.now() + rand(2, 4) * 60 * 1000);       // yra nuotykių – herojus grįžęs eina kitam iškart
      GM_setValue('advNext', Date.now() + rand(...ADV_EVERY) * 60 * 1000);
      startChore('advCheck', '/hero/adventures');
      return true;
    }
    if (hc().adv && advAllowed() && attackInMin() >= HOLD_HERO_ADV_MIN && !heroHold() && Date.now() >= (GM_getValue('advNext', 0) || 0)) {
      GM_setValue('advNext', Date.now() + rand(...ADV_EVERY) * 60 * 1000);
      startChore('advCheck', '/hero/adventures');
      return true;
    }
    if (COLLECT_TASKS && Date.now() >= (vget('taskNext', 0) || 0)) {
      vset('taskNext', Date.now() + rand(...TASK_EVERY) * 60 * 1000);
      startChore('tasks', '/tasks?t=village');
      return true;
    }
    if ((HERO_POINTS || HERO_AUTO_RES) && Date.now() >= (GM_getValue('heroAttrNext', 0) || 0)) {
      GM_setValue('heroAttrNext', Date.now() + rand(...HERO_ATTR_EVERY) * 60 * 1000);
      startChore('heroAttrs', '/hero/attributes');
      return true;
    }
    const starved = Date.now() - (GM_getValue('starvedTs', 0) || 0) < 3 * 60000;
    // herojaus kuprinės resursai keliauja į AKTYVŲ kaimą – kai yra naujesnių kaimų, 1 kaime jų neimam (jie skirti naujiems)
    if (HERO_RESOURCES && !notNewest() && (Date.now() >= (vget('heroResNext', 0) || 0) || (starved && Date.now() - (vget('heroResLast', 0) || 0) > 8 * 60000))) {
      vset('heroResLast', Date.now());
      vset('heroResNext', Date.now() + rand(...HERO_RES_EVERY) * 60 * 1000);
      const have = [1, 2, 3, 4].map(i => num(document.getElementById('l' + i)));
      const capEls = document.querySelectorAll('.capacity');
      const cw = num(capEls[0]), cg = num(capEls[1]);
      if (cw && cg && have.some((h, i) => h < (i < 3 ? cw : cg) * HERO_RES_BELOW)) {
        startChore('heroRes', '/hero/inventory');
        return true;
      }
    }
    if (!wHold && !ALTERNATE && !oasisTurn() && oasisChore()) return true;          // kaitaliojant (ALTERNATE) nuotykio eilės metu herojaus į oazę nesiunčiam
    if (WANDER && Math.random() < 0.10 && Date.now() >= (GM_getValue('wanderNext', 0) || 0)) {
      GM_setValue('wanderNext', Date.now() + rand(150, 300) * 60000);   // v21.95: „klajojimas“ rečiau (anksčiau kas 25–60 min.)
      const pages = ['/dorf2.php', '/statistics', '/report'];
      startChore('wander', pages[rand(0, pages.length - 1)]);
      return true;
    }
    return false;
  }

  async function onWander() {
    // Po pastato statybos centre žaidimas nukreipia į dorf2 – grįžtame į dorf1 (tik jei ką tik spaudėme statyti)
    if (!chorePending('wander')) {
      if (Date.now() - (GM_getValue('builtTs', 0) || 0) < 90000) later(rand(3, 8), () => (navTo('/dorf1.php')));
      else {
        // Atsidūrėme čia be jokio darbo (pvz. po reklamos ar perkrovimo) – kad botas neužstrigtų, po 1–2,5 min. grįžtame į dorf1, jei tu nieko nedarai
        let act = Date.now();
        ['mousemove', 'keydown', 'click', 'scroll', 'touchstart'].forEach(ev => document.addEventListener(ev, () => { act = Date.now(); }, { passive: true }));
        const back = () => { if (!enabled()) return; if (Date.now() - act < 45000) return later(rand(30, 60), back); log('Sargas: neveikiu dorf2/ataskaitose – grįžtu į dorf1'); navTo('/dorf1.php'); };
        later(rand(60, 150), back);
      }
      return;
    }
    GM_setValue('chore', '');
    await sleep(rand(6000, 35000));
    window.scrollBy(0, rand(100, 500));
    await sleep(rand(1500, 5000));
    finishChore();
  }

  async function onTasks() {
    if (!chorePending('tasks')) return;
    GM_setValue('chore', '');
    await sleep(rand(2000, 4000));
    let n = 0;
    const collectAll = async () => {
      for (let i = 0; i < 12; i++) {
        const b = document.querySelector('.task.achieved button.collect:not(.disabled), button.collect:not(.disabled)');
        if (!b) return;
        hClick(b); n++;
        log('Paimtas užduoties atlygis');
        await sleep(rand(2500, 4500));
      }
    };
    await collectAll();
    // bendrųjų užduočių atlygis eina į aktyvų kaimą – kai yra naujesnis kaimas, 1 kaime jų nerenkam (surinks naujame kaime)
    const skipGeneral = notNewest();
    const tab = skipGeneral ? null : [...document.querySelectorAll('a.tabItem')].find(a => !a.classList.contains('active'));
    if (tab) { hClick(tab); await sleep(rand(2500, 4000)); await collectAll(); }
    setStatus(n ? `paimta atlygių: ${n}` : 'atlygių nėra');
    finishChore();
  }

  // Narvai: kiek kuprinėje ir kiek uždėta (krepšio vieta – paskutinė įrangos vieta)
  function readCages() {
    // inventorius piešiamas vėliau – jei dar nenupieštas, nieko neperrašyti (kitaip narvų „būtų 0“)
    if (!document.querySelector('.heroItems .heroItem') || !document.querySelector('.equipmentSlots .heroItem')) {
      return { bagCnt: GM_getValue('cagesBag', 0) || 0, eqCnt: GM_getValue('cagesEq', 0) || 0, stale: true };
    }
    const bagIt = document.querySelector('.heroItems .item.item114');
    const bagCnt = bagIt ? parseInt(((bagIt.closest('.heroItem') || bagIt).querySelector('.count, [class*=count], [class*=amount]') || {}).textContent || '0', 10) || (bagIt ? 1 : 0) : 0;
    const eqIt = document.querySelector('.equipmentSlots .item.item114');
    const eqCnt = eqIt ? parseInt(((eqIt.closest('.heroItem') || eqIt).querySelector('.count, [class*=count], [class*=amount]') || {}).textContent || '0', 10) || 1 : 0;
    const oi = document.querySelector('.heroItems .item.item112');
    const oiCnt = oi ? parseInt(((oi.closest('.heroItem') || oi).querySelector('.count, [class*=count], [class*=amount]') || {}).textContent || '0', 10) || 1 : 0;
    GM_setValue('ointBag', oiCnt);
    GM_setValue('cagesBag', bagCnt); GM_setValue('cagesEq', eqCnt); GM_setValue('cagesDirty', 0);
    return { bagCnt, eqCnt };
  }
  async function waitInv() { for (let i = 0; i < 20 && !document.querySelector('.heroItems .heroItem'); i++) await sleep(500); }
  async function onCageCheck() {
    GM_setValue('chore', '');
    await sleep(rand(2500, 4500));
    await waitInv();
    const r = readCages();
    log('Narvai: kuprinėje', r.bagCnt, 'uždėta', r.eqCnt);
    const v = vget('xy', null);
    if (v && heroAtHome()) return startChore('oasisScan', `/karte.php?x=${v.x}&y=${v.y}`);
    finishChore();
  }
  async function onOintUse() {
    const setV = (el, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
    GM_setValue('chore', '');
    await sleep(rand(2500, 4500));
    readCages();
    const have = GM_getValue('ointBag', 0) || 0;
    const health = GM_getValue('heroHealth', 0) || 0;
    const use = Math.min(have, OINTMENT_MAX_USE, Math.max(0, Math.round(OINTMENT_TO - health)));
    const it = document.querySelector('.heroItems .item.item112');
    if (!it || use < 1) { setStatus('tepalų nėra arba nereikia'); return finishChore(); }
    hClick(it.closest('.heroItem') || it);
    await sleep(rand(1500, 2500));
    const dlg = [...document.querySelectorAll('.dialogContents, .dialog')].find(e => e.offsetParent && e.querySelector('input') && e.querySelector('button'));
    const inp = dlg && dlg.querySelector('input');
    const btn = dlg && [...dlg.querySelectorAll('button')].find(b => /green/.test(b.className) && !/cancel|atšaukti/i.test(b.textContent));
    if (!inp || !btn) { setStatus('tepalo naudojimo langas kitoks – nenaudoju'); return finishChore(); }
    setV(inp, String(use));
    await sleep(rand(700, 1500));
    hClick(btn);
    await sleep(rand(2500, 4000));
    log(`Panaudota tepalų: ${use}`);
    GM_setValue('oasisNote', hhmm(Date.now()) + ` panaudota tepalų ${use}`);
    GM_setValue('heroHealthTs', 0);                       // perskaityti tikrą sveikatą iš naujo
    GM_setValue('oasisNext', 0);
    readCages();
    finishChore();
  }

  // ---- v23.13: ŠALMŲ KEITIMAS TRENIRUOJANT. Treniravimo laikas nustatomas užsakymo metu, o šalmo premija galioja kaime, kuriame yra karžygys.
  //  Todėl karžygio kaime (karžygys namie) prieš didesnį užsakymą uždedamas kareivinių / arklidės šalmas iš kuprinės, o po užsakymo grąžinamas
  //  nuolatinis (tas, kuris buvo uždėtas prieš keitimą; numatytas – Konsulo, +800 KT/d.). Daiktai keičiami tik karžygiui esant namie (žaidimo taisyklė).
  //  Šalmų ID: kareivinės 15 Archonto −20 %, 14 Kario −15 %, 13 Samdinio −10 %; arklidė 12 Sunk. kavalerijos −20 %, 11 Kavalerijos −15 %, 10 Raitelio −10 %; 9 Konsulo.
  const HELM_BARR = [15, 14, 13], HELM_STAB = [12, 11, 10], HELM_KEEP_DEF = 9, HELM_MIN_MIN = 20;
  const helmOn = () => GM_getValue('helmSwap', true);
  const helmInv = () => jget('helmInv', null);                            // { eq: id|0, bag: [id...], ts }
  function helmReadInv() {
    if (!document.querySelector('.heroItems .heroItem')) return helmInv();
    const id = el => +(((el && el.className) || '').match(/\bitem(\d+)\b/) || [])[1] || 0;
    const eq = id(document.querySelector('.equipmentSlots .helmet .item'));
    const bag = [...document.querySelectorAll('.heroItems .heroItem .item')].map(id).filter(x => x >= 1 && x <= 15);
    const inv = { eq, bag, ts: Date.now() }; jset('helmInv', inv); return inv;
  }
  function helmWant(unit) {                                              // kuris šalmas tinka šiam pastatui (geriausias iš turimų)
    const n = +String(unit || '').replace(/\D/g, '');
    const pref = n >= 1 && n <= 3 ? HELM_BARR : n >= 4 && n <= 6 ? HELM_STAB : null;
    const inv = helmInv(); if (!pref || !inv) return 0;
    return pref.find(h => h === inv.eq || inv.bag.includes(h)) || 0;
  }
  // grąžina true, jei išėjo keisti šalmo (onTrain turi sustoti)
  function helmBeforeTrain(plan, n, unitSec) {
    if (!helmOn() || plan.dump || String(DID) !== String(GM_getValue('heroHomeDid', '')) || !heroAtHome()) return false;
    if (!(n * (unitSec || 0) >= HELM_MIN_MIN * 60)) return false;
    if (Date.now() - (GM_getValue('helmTryTs', 0) || 0) < 10 * 60000) return false;   // ką tik bandyta – nekartojam ratu
    const inv = helmInv();
    if (!inv || Date.now() - inv.ts > 6 * 3600000) { GM_setValue('helmTryTs', Date.now()); jset('helmSwapJob', { want: 0, url: PATHN(location.pathname) + LOCS() }); startChore('helmEquip', '/hero/inventory'); return true; }   // pirma pažiūrim kuprinę
    const want = helmWant(plan.unit); if (!want || inv.eq === want) return false;
    GM_setValue('helmTryTs', Date.now());
    const keep = HELM_BARR.includes(inv.eq) || HELM_STAB.includes(inv.eq) || !inv.eq ? (GM_getValue('helmKeep', HELM_KEEP_DEF) || HELM_KEEP_DEF) : inv.eq;
    GM_setValue('helmKeep', keep);
    jset('helmSwapJob', { want, url: PATHN(location.pathname) + LOCS() });
    setStatus(`šalmas: uždedu treniravimo šalmą (item${want}) prieš ${n} × ${plan.unit}`);
    startChore('helmEquip', '/hero/inventory'); return true;
  }
  async function helmClick(id) {
    const it = document.querySelector('.heroItems .heroItem .item.item' + id); if (!it) return false;
    await hClick(it); await sleep(rand(2000, 3500));
    const inv = helmReadInv(); return !!inv && inv.eq === id;
  }
  async function onHelmEquip() {
    GM_setValue('chore', ''); await sleep(rand(2000, 3500)); await waitInv();
    const job = jget('helmSwapJob', null) || {}; let inv = helmReadInv();
    let want = job.want; if (!want && job.url) { const pl = jget('trainPlan', null); want = helmWant(pl && pl.unit); }
    if (want && inv && inv.eq !== want) {
      const ok = heroAtHome() && await helmClick(want);
      if (ok) { GM_setValue('helmBack', 1); log(`Šalmas uždėtas: item${want} (treniravimui)`); } else log('Šalmo uždėti nepavyko (karžygys ne namie?) – treniruoju be jo');
    }
    jset('helmSwapJob', null);
    if (job.url) return startChore('train', job.url);                    // atgal į kareivines / arklidę – tas pats užsakymas
    finishChore();
  }
  async function onHelmBack() {
    GM_setValue('chore', ''); await sleep(rand(2000, 3500)); await waitInv();
    const keep = GM_getValue('helmKeep', HELM_KEEP_DEF) || HELM_KEEP_DEF; let inv = helmReadInv();
    if (inv && inv.eq === keep) { GM_setValue('helmBack', 0); return finishChore(); }
    if (!heroAtHome()) { setStatus('šalmas: karžygys ne namie – grąžinsiu vėliau'); return finishChore(); }
    const ok = await helmClick(keep);
    if (ok || !(inv && inv.bag.includes(keep))) { GM_setValue('helmBack', 0); log(ok ? `Šalmas grąžintas: item${keep}` : `Nuolatinio šalmo item${keep} kuprinėje nėra – paliekam`); }
    finishChore();
  }
  function helmBackChore() {
    if (!GM_getValue('helmBack', 0) || !heroAtHome() || Date.now() - (GM_getValue('helmBackTs', 0) || 0) < 5 * 60000) return false;
    GM_setValue('helmBackTs', Date.now()); startChore('helmBack', '/hero/inventory'); return true;
  }
  async function onCageEquip() {
    const setV = (el, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
    GM_setValue('chore', '');
    await sleep(rand(2500, 4500));
    await waitInv();
    const t = jget('oasisTarget', null);
    const before = readCages();
    const add = t && t.cage ? t.cage - before.eqCnt : 0;
    if (!t || add <= 0) { if (t) return startChore('oasisSend', `/build.php?gid=16&tt=2&x=${t.x}&y=${t.y}`); return finishChore(); }
    const bagIt = document.querySelector('.heroItems .item.item114');
    if (!bagIt || before.bagCnt < add) { setStatus('narvų kuprinėje per mažai'); return finishChore(); }
    hClick(bagIt.closest('.heroItem') || bagIt);
    await sleep(rand(1500, 2500));
    // lietuviškai: langas „Narvas“, laukas „Uždedamų narvų skaičius“, mygtukai „Atšaukti“ / „Ekipuoti“ (patikrinta)
    const dlg = [...document.querySelectorAll('.dialogContents, .dialog, [class*=dialog]')].filter(e => e.offsetParent && /cage|narv/i.test(e.textContent) && e.querySelector('input') && e.querySelector('button'))
      .sort((a, b) => a.textContent.length - b.textContent.length)[0];
    const inp = dlg && dlg.querySelector('input');
    const eqBtn = dlg && [...dlg.querySelectorAll('button')].find(b => /^\s*(equip|ekipuoti)\s*$/i.test(b.textContent));
    if (!inp || !eqBtn) { setStatus('narvų uždėjimo langas kitoks – nedarau'); return finishChore(); }
    setV(inp, String(add));
    await sleep(rand(700, 1500));
    hClick(eqBtn);
    await sleep(rand(2500, 4000));
    const after = readCages();
    log('Narvai uždėti:', after.eqCnt);
    if (after.eqCnt < t.cage) { setStatus(`narvų uždėta tik ${after.eqCnt} – nesiunčiu`); return finishChore(); }
    GM_setValue('cagesDirty', 1);
    startChore('oasisSend', `/build.php?gid=16&tt=2&x=${t.x}&y=${t.y}`);
  }

  // ---- KUPRINĖS RESURSAI PELNE (v21.61): herojaus kuprinėje atsiradę resursai (oazių premija, nuotykiai, užduotys) į pelną patenka tik kai perkeliami į sandėlį –
  //      kiek perkelta, įrašoma į 'bagLog' ir rodoma „Pelnas 24 val.“ skliausteliuose (su kuprine) ir pelno lange ----
  function bagLog24() { return (jget('bagLog', []) || []).filter(e => Date.now() - e.ts < 24 * 3600000); }
  function bagSum24() { return bagLog24().reduce((a, e) => a + (e.amt || 0), 0); }
  function statsBtnText() {                                                // „Pelnas 24 val.: +N (su kuprine +M)“
    const st = jget('stats', []).filter(e => Date.now() - e.ts < 24 * 3600000), net = st.reduce((a, e) => a + e.loot - e.lost, 0), bag = bagSum24();
    const sg = n => `${n >= 0 ? '+' : ''}${Math.round(n).toLocaleString('lt-LT')}`;
    return `Pelnas 24 val.: ${sg(net)} (su kuprine ${sg(net + bag)})`;
  }
  function bagNote(amt) {
    if (!(amt > 0)) return;
    const l = bagLog24(); l.push({ ts: Date.now(), amt: Math.round(amt), did: DID }); jset('bagLog', l.slice(-300));
    log(`Kuprinės resursai perkelti: ${Math.round(amt)} (per 24 val. ${bagSum24()})`);
  }
  async function onInventory() {
    if (!chorePending('heroRes')) return;
    GM_setValue('chore', '');
    await sleep(rand(2000, 4000));
    // kuprinėje resursų daiktai rodo kiekį (pvz. 477); ieškom .item su skaičiumi ≥ 50 (tepalai/kiti turi mažiau)
    const cnt = e => parseInt(((e.querySelector('.count') || e).textContent || '').replace(/\D/g, ''), 10) || 0;
    const items = [...document.querySelectorAll('.item')].filter(e => e.offsetParent && cnt(e) >= 50);
    const byCls = document.querySelector('.item.item145, .item.item146, .item.item147, .item.item148');
    const item = (byCls && byCls.offsetParent ? byCls : null) || items[0];
    // kiek resursų kuprinėje (tie patys daiktai, kuriuos renkamės): prieš ir po perkėlimo → kiek perkelta
    const bagTotal = () => { const a = [...document.querySelectorAll('.item.item145, .item.item146, .item.item147, .item.item148')].filter(e => e.offsetParent); return (a.length ? a : [...document.querySelectorAll('.item')].filter(e => e.offsetParent && cnt(e) >= 50)).reduce((s, e) => s + cnt(e), 0); };
    const bagBefore = item ? bagTotal() : 0, stack = item ? cnt(item) : 0;
    let moved = false;
    if (!item) { setStatus('kuprinėje resursų nėra'); vset('heroResNext', Date.now() + 60 * 60 * 1000); }
    else {
      hClick(item);
      await sleep(rand(1000, 1800));
      // paspaudus daiktą išsiskleidžia meniu: „panaudoti“ / „Informacija“ / „Rūšiuoti“
      const vis = e => e.offsetParent !== null;
      const useEl = [...document.querySelectorAll('button, a, li, div, span')].filter(vis)
        .find(e => e.children.length < 3 && /^(panaudoti|naudoti|use)$/i.test((e.textContent || '').trim()));
      if (useEl) { hClick(useEl); await sleep(rand(1200, 2000)); }
      const dlgRoot = [...document.querySelectorAll('.dialogContents, .dialog, [class*=dialog]')].filter(vis)
        .find(e => /Perkelti resursus|Transfer resources/i.test(e.textContent || ''));
      if (!dlgRoot) { log('Perkėlimo dialogas neatsidarė'); setStatus('perkėlimo lango nerasta – nedarau'); }
      else {
        const bts = [...dlgRoot.querySelectorAll('button')].filter(vis);
        const max = bts.find(b => /didžiaus|daugiaus|maksim|maximum/i.test(b.textContent));
        if (!max) { log('Hero resursų langas, mygtukai:', bts.map(b => clean(b.textContent).trim()).join(' ; ')); setStatus('NEPAVYKO rasti „Perkelti didžiausią galimą kiekį“'); }
        else {
          hClick(max);
          await sleep(rand(1000, 1800));
          const tr = [...dlgRoot.querySelectorAll('button')].filter(vis).find(b => /^(perkelti|transfer)$/i.test(clean(b.textContent).trim()));
          if (tr && !tr.disabled && !/disabled/.test(tr.className)) { hClick(tr); moved = true; log('Hero resursai perkelti į sandėlį'); setStatus('hero resursai perkelti'); }
          else setStatus('perkelti nėra ką (sandėlis pilnas?)');
        }
      }
      await sleep(rand(2000, 3000));
      if (moved) {                                                         // kiek perkelta: kuprinės skirtumas; jei puslapis dar nepasikeitė – paspausto daikto kiekis
        let after = null; try { after = bagTotal(); } catch (e) {}
        bagNote(after !== null && after < bagBefore ? bagBefore - after : stack);
      }
    }
    finishChore();
  }

  // Nuotykių puslapis: pirmas "advCheck" ar yra ką tyrinėti, paskui sveikata, paskui "advGo"
  const explorable = () => [...document.querySelectorAll('button')].filter(b =>
    b.offsetParent && !b.disabled && !/purple/.test(b.className) && !/video/i.test(b.textContent) && b.closest('table, [class*=adventure]'));

  // Kol herojus jau iškeliavęs į nuotykį, nuotykių puslapyje galima iš anksto peržiūrėti reklamas KITAM nuotykiui
  // (−25 % trukmė ir sunkesnis). Kartą per kiekvieną išvykimą. Reklamą žiūri tu – ekrano nuolat stebi žmogus.
  const ADV_ADS_AHEAD = true;
  function advAdsChore() {
    if (!ADV_ADS_AHEAD || !VIDEO_BOOST || !GM_getValue('videoBoost', true) || Date.now() < (GM_getValue('videoOffUntil', 0) || 0)) return false;
    if (heroAtHome()) { GM_setValue('advAdsDone', 0); return false; }
    if (GM_getValue('lastTrip', '') !== 'adv' || GM_getValue('advAdsDone', 0)) return false;
    if (Date.now() < (GM_getValue('advAdsNext', 0) || 0)) return false;
    GM_setValue('advAdsNext', Date.now() + rand(2, 4) * 60000);
    startChore('advAds', '/hero/adventures');
    return true;
  }
  async function watchAdvAds() {
    const rows = [...document.querySelectorAll('button')].filter(b => /Tyrinėti|Explore/i.test(b.textContent) && b.offsetParent).length;
    if (!rows) { setStatus('nuotykių reklamos: kito nuotykio nėra'); return finishChore(); }
    GM_setValue('advAdsDone', 1);                                  // kartą per išvykimą
    // Sunkumo reklama iš anksto NEspaudžiama: herojus nuotykyje dar praranda sveikatą, o sveikata tikrinama tik prieš siuntimą (onAdventures)
    const boxes = ['.videoFeatureBonusBox.adventureDuration'];
    for (const sel of boxes) {
      const box = document.querySelector(sel);
      const vb = box && [...box.querySelectorAll('button')].find(b => b.offsetParent && !b.disabled && !/disabled/.test(b.className));
      if (!vb) continue;
      const what = /Difficulty/.test(sel) ? 'kito nuotykio sunkumas' : 'kito nuotykio trukmė −25 %';
      log('Nuotykio reklama iš anksto:', what);
      setStatus('žiūrima reklama: ' + what);
      hClick(vb);
      await sleep(rand(...VIDEO_WAIT) * 1000);
      const vd = document.querySelector('.videoFeatureVideoDialog');
      if (vd && vd.offsetParent) {
        GM_setValue('videoOffUntil', Date.now() + 2 * 3600 * 1000);
        setStatus('reklamos langas neužsidarė – reklamos išjungtos 2 val.');
        return;                                                    // sargas po kelių min. grąžins į dorf1
      }
      await sleep(rand(1500, 3000));
    }
    setStatus('nuotykių reklamos peržiūrėtos');
    finishChore();
  }
  async function onAdventures() {
    const isCheck = chorePending('advCheck'), isGo = chorePending('advGo'), isAds = chorePending('advAds');
    if (!isCheck && !isGo && !isAds) return;
    GM_setValue('chore', '');
    await sleep(rand(2500, 4000));
    if (isAds) return watchAdvAds();
    const btns = explorable();
    if (!btns.length) { GM_setValue('advNoneUntil', Date.now() + rand(25, 40) * 60000); setStatus('nuotykių nėra – karžygys toliau puola'); return finishChore(); }
    if (!heroAtHome()) { setStatus('nuotykis: karžygys kelyje – palauksiu'); return finishChore(); }
    if (isCheck) { startChore('heroHealth', '/hero/attributes'); return; }
    // Reklamos prieš siuntimą: trukmė −25 % ir (jei sveikata gera) sunkesnis nuotykis
    const hNow = GM_getValue('heroHealth', 0) || 0;
    const boxes = ['.videoFeatureBonusBox.adventureDuration'];
    if (ADV_HARD && hNow >= ADV_HARD_MIN_HEALTH) boxes.push('.videoFeatureBonusBox.adventureDifficulty');
    for (const sel of boxes) {
      if (!(VIDEO_BOOST && GM_getValue('videoBoost', true) && Date.now() >= (GM_getValue('videoOffUntil', 0) || 0))) break;
      const box = document.querySelector(sel);
      const vb = box && [...box.querySelectorAll('button')].find(b => b.offsetParent && !b.disabled && !/disabled/.test(b.className));
      if (vb) {
        hClick(vb);
        const what = /Difficulty/.test(sel) ? 'sunkesnis nuotykis' : 'nuotykio trukmė −25 %';
        log('Nuotykio reklama paleista:', what);
        setStatus('žiūrima reklama: ' + what);
        await sleep(rand(...VIDEO_WAIT) * 1000);
        const vd = document.querySelector('.videoFeatureVideoDialog');
        if (vd && vd.offsetParent) {
          GM_setValue('videoOffUntil', Date.now() + 2 * 3600 * 1000);
          setStatus('reklamos langas neužsidarė – nuotykio nesiunčiu, reklamos išjungtos 2 val.');
          return;                                   // sargas po kelių min. grąžins į dorf1
        }
        await sleep(rand(1500, 3000));
      }
    }
    const btns2 = explorable();
    if (!btns2.length) { GM_setValue('advNoneUntil', Date.now() + rand(25, 40) * 60000); setStatus('nuotykių nebėra'); return finishChore(); }
    if (!heroAtHome()) { setStatus('nuotykis: karžygys kelyje – nesiunčiu'); return finishChore(); }
    hClick(btns2[0]);
    GM_setValue('lastTrip', 'adv'); GM_setValue('oasisNext', 0); GM_setValue('oasisSinceAdv', 0);
    log('Hero siunčiamas į nuotykį');
    await sleep(rand(2000, 3000));
    const dlg = document.querySelector('.dialogContents button.green');     // jei prašo patvirtinimo
    if (dlg) { hClick(dlg); await sleep(rand(1500, 2500)); }
    setStatus('hero išsiųstas į nuotykį');
    finishChore();
  }

  const heroInputVal = n => parseInt((document.querySelector(`input[name=${n}]`) || {}).value, 10) || 0;
  // „+" mygtukai eina ta pačia tvarka kaip laukai (strength, off, def, resursai)
  const heroPlus = n => {
    const idx = ['power', 'offBonus', 'defBonus', 'productionPoints'].indexOf(n);
    return document.querySelectorAll('.heroAttributes button.plus, .attributes button.plus')[idx] || null;
  };

  // Nepanaudotus taškus skirsto pagal taisyklę: bent HERO_STR_MIN į strength, kas HERO_STR_EVERY-as taškas į strength,
  // po per didelio nuotykio nuostolio kitas taškas į strength, visi kiti į resursus.
  async function allocatePoints() {
    const pts = parseInt((document.querySelector('.pointsAvailable') || {}).textContent, 10) || 0;
    if (pts <= 0) return;
    let str = heroInputVal('power'), off = heroInputVal('offBonus'), def = heroInputVal('defBonus'), res = heroInputVal('productionPoints');
    const startStr = str, startRes = res;
    let flag = !!GM_getValue('strFlag', 0);
    const mode = GM_getValue('heroPtsMode', HERO_FIGHT ? 'atack' : 'deff');      // mygtukas: 'atack' – visi į jėgą; 'deff' – kiekvienų 4 taškų: 1 jėga + 3 resursai
    let ctr = (GM_getValue('heroDefCtr', 0) || 0) % 4;
    const plan = { power: 0, productionPoints: 0 };
    for (let i = 0; i < pts; i++) {
      const total = str + off + def + res + 1;
      let target = 'productionPoints';
      if (mode === 'atack') target = 'power';
      else if (mode === 'deff') { target = ctr % 4 === 0 ? 'power' : 'productionPoints'; ctr++; }
      else if (str < HERO_STR_MIN) target = 'power';
      else if (flag) { target = 'power'; flag = false; }
      else if (total % HERO_STR_EVERY === 0) target = 'power';
      plan[target]++;
      if (target === 'power') str++; else res++;
    }
    for (const n of ['power', 'productionPoints']) {
      for (let k = 0; k < plan[n]; k++) {
        const btn = heroPlus(n);
        if (!btn || btn.disabled || btn.classList.contains('disabled')) break;
        hClick(btn);
        await sleep(rand(400, 1100));
      }
    }
    if (heroInputVal('power') !== startStr + plan.power || heroInputVal('productionPoints') !== startRes + plan.productionPoints) {
      setStatus('hero taškų „+" mygtukai nesuveikė – nesaugau, reikia pataisyti skriptą');
      return;
    }
    await sleep(rand(800, 1600));
    const save = [...document.querySelectorAll('button')].find(b => /save changes|įrašyti pakeitimus|speichern/i.test(b.textContent) && !b.classList.contains('disabled'));
    if (!save) { setStatus('hero taškų išsaugoti nepavyko (nėra „Save changes")'); return; }
    hClick(save);
    await sleep(rand(1500, 2500));
    const dlg = document.querySelector('.dialogContents button.green');
    if (dlg) { hClick(dlg); await sleep(rand(1200, 2000)); }
    GM_setValue('strFlag', flag ? 1 : 0);
    if (mode === 'deff') GM_setValue('heroDefCtr', ctr % 4);
    log(`Hero taškai (${mode === 'deff' ? 'DEFF' : mode === 'atack' ? 'ATACK' : 'taisyklė'}): strength +${plan.power}, resursai +${plan.productionPoints}`);
    setStatus(`hero taškai paskirstyti: strength +${plan.power}, resursai +${plan.productionPoints}`);
  }

  // v22.43: Herojaus gamyba – TIK mediena / molis / geležis: ta, kurios herojaus kaime (ten keliauja jo gamyba) yra MAŽIAUSIAI; ją ir laiko.
  //         Perjungia tik kai kita žaliava tampa mažesnė bent HERO_RES_HYST talpos dalimi (kad nešokinėtų) ir ne dažniau kaip kas HERO_RES_SWITCH_H val.
  //         „Visi“ ir grūdai – niekada (jei įjungti – perjungiama iš karto)
  const HERO_RES_HYST = 0.05;
  async function switchProduction() {
    const btns = [...document.querySelectorAll('button.pickProductionType')];
    if (!btns.length) return;
    const kindOf = b => /lumber_small/.test(b.innerHTML) ? 1 : /clay_small/.test(b.innerHTML) ? 2 : /iron_small/.test(b.innerHTML) ? 3 : /crop_small/.test(b.innerHTML) ? 4 : 0;
    const cur = btns.find(b => b.classList.contains('active'));
    const curKind = cur ? kindOf(cur) : null;
    const okKind = curKind >= 1 && curKind <= 3;
    if (okKind && Date.now() < (GM_getValue('prodNext', 0) || 0)) return;
    // v22.52: herojaus resursai keliauja į jo NAMŲ kaimą – jį imame iš žaidimo API (ne iš to, kur herojus dabar stovi), atsargos – to kaimo (≤ 90 min. senumo).
    // Jei namų kaimo atsargos senos – nekeičiam (anksčiau imdavo atidaryto kaimo atsargas – todėl rinkdavosi ne tą resursą)
    let api = null;
    try { const r = await gameFetch('/api/v1/hero/v2/screen/attributes', 'GET'); if (r.ok) api = heroHomeFromApi(await r.json()); } catch (e) {}
    const hd = (api && api.home) || GM_getValue('heroHomeDid', ''), sn = hd ? GM_getValue('stockNow@' + hd, null) : null;
    if (!hd) return;
    let h, cw, where = '„' + ((ownVillageList().find(v => v.did === hd) || {}).name || (api && api.name) || hd) + '“';
    if (sn && sn.h && Date.now() - (sn.ts || 0) < 90 * 60000) { h = sn.h; cw = sn.cw; }
    else if (String(DID) === hd) { h = [1, 2, 3, 4].map(i => num(document.getElementById('l' + i))); cw = num(document.querySelectorAll('.capacity')[0]); }
    else { const t = (jget('villStock', {}) || {})[hd]; if (plusOn() && t && t.have && Date.now() - t.ts < 60 * 60000) { h = t.have; cw = t.cw; }   // v22.90: Plus apžvalgos duomenys
      else { setStatus(`hero gamyba: ${where} atsargos nežinomos (senos) – nekeičiu`); return; } }
    if (!cw || !h || h.length < 3) return;
    // v22.90: su Plus – mažiausiai turimas resursas VISOJE sąskaitoje (visų kaimų suma iš Plus apžvalgos, ≤ 60 min. senumo, ≥ 75 % kaimų);
    //         be Plus (ar duomenys seni) – kaip anksčiau: mažiausias herojaus namų kaime
    let base = h, scope = where;
    try { if (plusOn()) { const vs = jget('villStock', {}) || {}, all = allVillages().map(String), tot = [0, 0, 0]; let n = 0;
      for (const d of all) { const t = d === String(DID) ? { have: [1, 2, 3].map(i => num(document.getElementById('l' + i))), ts: Date.now() } : vs[d];
        if (t && t.have && Date.now() - t.ts < 60 * 60000) { for (const k of [0, 1, 2]) tot[k] += t.have[k] || 0; n++; } }
      if (n >= Math.ceil(0.75 * all.length)) { base = tot; scope = `visi kaimai (${n})`; } } } catch (e) {}
    const low = [0, 1, 2].sort((a, b) => base[a] - base[b] || a - b)[0] + 1;   // 1 mediena, 2 molis, 3 geležis
    if (curKind === low) return;
    if (okKind && base[curKind - 1] - base[low - 1] < HERO_RES_HYST * cw * (base === h ? 1 : 3)) return;   // skirtumas per mažas – laikom esamą
    const target = btns.find(b => kindOf(b) === low);
    if (!target || target.classList.contains('active')) return;
    hClick(target);
    await sleep(rand(1500, 2500));
    const dlg = document.querySelector('.dialogContents button.green');
    if (dlg) { hClick(dlg); await sleep(rand(1200, 2000)); }
    GM_setValue('prodNext', Date.now() + HERO_RES_SWITCH_H * 3600 * 1000);
    const names = ['visi', 'mediena', 'molis', 'geležis', 'grūdai'];
    log(`Hero gamyba: ${names[curKind || 0]} → ${names[low]} (${scope}: mediena ${Math.round(base[0])}, molis ${Math.round(base[1])}, geležis ${Math.round(base[2])})`);
    setStatus(`hero gamyba: ${names[low]}`);
  }

  // Po oazės puolimo: grįžus herojui palyginti sveikatą prieš ir po (žaidimas nuostolio neparodo) – užrašoma mygtuke „Oazės“
  function noteOasisLoss(h) {
    const ob = jget('oasisBefore', null);
    if (!ob || !heroAtHome() || Date.now() - ob.ts < 3 * 60000) return;
    const loss = ob.h - h;
    const msg = `${ob.x}|${ob.y}: sveikata ${Math.round(ob.h)}→${Math.round(h)} % (nuostolis ${Math.round(loss)}, prognozė ${Math.round(ob.pred)}, k=${calK().toFixed(2)})`;
    GM_setValue('oasisNote', hhmm(Date.now()) + ' ' + msg);
    log('Oazės rezultatas:', msg);
    const hist = jget('oasisHist', []); hist.push({ t: Date.now(), x: ob.x, y: ob.y, before: ob.h, after: h, pred: ob.pred, raw: ob.raw || 0, ei: ob.ei || 0, total: ob.total || 0 }); jset('oasisHist', hist.slice(-60));
    jset('oasisBefore', null);
  }
  async function onAttributes() {
    const isHealth = chorePending('heroHealth'), isAttrs = chorePending('heroAttrs');
    if (!isHealth && !isAttrs) {
      // Tu pats atidarei herojaus atributus (pvz. paskirstai taškus) – skriptas tyliai perskaito naują jėgą ir sveikatą
      const passive = () => {
        try {
          readHeroAttack();
          const vals = [...document.querySelectorAll('.value')].map(e => e.textContent).filter(t => /%/.test(t));
          const h = vals.length ? parseFloat(vals[0].replace(/[^\d.]/g, '')) : null;
          if (h !== null && !isNaN(h)) { GM_setValue('heroHealth', h); GM_setValue('heroHealthTs', Date.now()); noteOasisLoss(h); }
        } catch (e) {}
      };
      setTimeout(passive, 2500); setInterval(passive, 8000);
      return;
    }
    GM_setValue('chore', '');
    await sleep(rand(2500, 4000));
    const vals = [...document.querySelectorAll('.value')].map(e => e.textContent).filter(t => /%/.test(t));
    const h = vals.length ? parseFloat(vals[0].replace(/[^\d.]/g, '')) : null;
    if (h !== null && !isNaN(h)) { GM_setValue('heroHealth', h); GM_setValue('heroHealthTs', Date.now()); noteOasisLoss(h); }
    // Ankstesnio nuotykio sveikatos nuostolis (apytikris: sveikata prieš išsiunčiant − dabar)
    const before = jget('advBefore', null);
    if (before && h !== null && Date.now() - before.ts > 25 * 60000) {
      if (Date.now() - before.ts < 8 * 3600000) {
        const loss = before.h - h;
        GM_setValue('strFlag', loss > HERO_LOSS_MAX ? 1 : 0);
        log(`Nuotykio sveikatos nuostolis ~${Math.round(loss)}%`);
      }
      jset('advBefore', null);
    }

    if (HERO_POINTS) await allocatePoints();
    readHeroAttack();                                   // jėga skaitoma PO taškų paskirstymo (kad neliktų senos reikšmės)
    if (HERO_AUTO_RES && GM_getValue('heroAutoRes', true)) await switchProduction();

    if (!isHealth) {
      if (Date.now() - (GM_getValue('oasisAfterAttr', 0) || 0) < 10 * 60000) {   // atėjome dėl oazės – iškart atgal į žemėlapį
        GM_setValue('oasisAfterAttr', 0);
        const v = vget('xy', null);
        if (v && heroAtHome()) { startChore('oasisScan', `/karte.php?x=${v.x}&y=${v.y}`); return; }
      }
      return finishChore();
    }
    if (h === null || isNaN(h)) { setStatus('hero sveikatos neperskaičiau – nuotykio nesiunčiu'); return finishChore(); }
    if (h < hc().advMin) { GM_setValue('advBadgeNext', Date.now() + rand(8, 15) * 60000); setStatus(`hero sveikata ${Math.round(h)}% – nesiunčiu`); return finishChore(); }
    jset('advBefore', { h, ts: Date.now() });
    startChore('advGo', '/hero/adventures');
  }

  // ---------- Oazės ----------
  const clean = t => String(t || '').replace(/[\u200e\u200f\u202a-\u202e]/g, '').replace(/\u2212/g, '-');
  function heroAtHome() {
    const e = [...document.querySelectorAll('.heroStatus .heroHome')].find(x => !x.classList.contains('hide'));
    return !!e;
  }
  function villageXY() {
    const e = document.querySelector('#sidebarBoxVillageList .listEntry.village.active .coordinatesGrid, #sidebarBoxVillageList .listEntry.active .coordinates');
    const t = clean(e ? e.textContent : '');
    const m = t.match(/(-?\d+)\s*\|\s*(-?\d+)/);
    if (m) { const v = { x: +m[1], y: +m[2] }; vset('xy', v); return v; }
    return vget('xy', null);
  }
  function readHeroAttack() {
    const box = document.querySelector('.heroAttributes');
    const m = box && clean(box.innerText).match(/(?:Fighting strength|Jėga)\D*([\d.,]+)/i);
    let a = m ? parseInt(m[1].replace(/[.,]/g, ''), 10) : 0;
    if (!a) a = 100 + 100 * (parseInt((document.querySelector('input[name=power]') || {}).value, 10) || 0);   // atsarginė formulė (patikrinta: 5 taškai = 600)
    if (a) {
      const old = GM_getValue('heroAttack', 0) || 0;
      GM_setValue('heroAttack', a);
      if (!old || Math.abs(a - old) / old >= 0.15) { GM_setValue('oasisCache', '{}'); GM_setValue('oasisNext', 0); }   // jėga pasikeitė – seni „per stipri“ sprendimai negalioja
    }
  }
  // SAVIKALIBRACIJA: faktinis sveikatos nuostolis (prieš/po) / žaidimo formulės prognozė – mediana iš paskutinių oazių rezultatų.
  // Formulė (D/A)^1.5 – apytikslė, todėl prognozė dauginama iš šio koeficiento (0.5–3); kol rezultatų <3 – 1.3 (atsarga)
  function calK() {
    const r = jget('oasisHist', []).filter(h => h.raw >= 3 && h.before != null && h.after != null).slice(-12)
      .map(h => Math.max(0, h.before - h.after) / h.raw).sort((a, b) => a - b);
    if (r.length < 3) return 1.3;
    const med = r.length % 2 ? r[(r.length - 1) / 2] : (r[r.length / 2 - 1] + r[r.length / 2]) / 2;
    return Math.min(3, Math.max(0.5, med * 1.1));                         // +10 % atsarga
  }
  // Kovos prognozė: x = (D/A)^1.5; puolimas: herojus netenka ~100·x sveikatos, plėšimas: ~100·x/(1+x)
  function predictLoss(defense, attack, raid) {
    if (!attack) return 999;
    if (defense <= 0) return 0;
    const x = Math.pow(defense / attack, 1.5);
    if (x >= 1 && !raid) return 999;                // puolime pralaimėjus herojus žūtų; plėšime – tik didelis nuostolis
    return 100 * (raid ? x / (1 + x) : x);
  }
  // Žaidimo duomenys imami TIK atidarius atitinkamą puslapį (kaip žmogus): žemėlapis – karte.php, ūkių sąrašas – Susibūrimo vieta.
  const onKarte = () => PATHN(location.pathname).includes('karte');
  const API_PAGE = [
    [/\/api\/v1\/map\//, onKarte, 'žemėlapis'],
    [/\/api\/v1\/graphql/, () => false, 'aukcionas pašalintas'],
    [/\/api\/v1\/farm-list/, () => PATHN(location.pathname).includes('build') && /gid=16|tt=99/.test(LOCS()), 'ūkių sąrašas']];
  function apiGuard(url) {
    const g = API_PAGE.find(a => a[0].test(url));
    if (g && !g[1]()) { log('Užklausa užblokuota – ' + g[2] + ' skaitomas tik atidarius tą puslapį:', url); throw new Error('api-blocked ' + g[2]); }
  }
  // TIK TAIP kviečia pats žaidimas (patikrinta jo kliento kode: Travian.api = fetch('/api/v1/' + kelias, { method, body: JSON.stringify(data),
  // headers: { 'content-type': 'application/json; charset=UTF-8' } })). Jokių papildomų antraščių (anksčiau skriptas dar siuntė X-Requested-With)
  const gameFetch = (url, method, body) => fetch(url, { method, body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'content-type': 'application/json; charset=UTF-8' } });
  async function api(url, body) {
    apiGuard(url);
    const r = await gameFetch(url, 'POST', body);
    if (!r.ok) throw new Error('api ' + r.status);
    return r.json();
  }
  // ---- ŽEMĖLAPIO LANGELIAI: skaitomi TIK žemėlapio puslapyje (tileFetch) ir saugomi; kitur naudojama išsaugota kopija (tileCached) ----
  function tileStore(x, y, info) {
    const all = jget('tileInfo', {}), now = Date.now();
    all[x + '|' + y] = info;
    for (const k of Object.keys(all)) if (now - all[k].ts > 6 * 3600000) delete all[k];
    const ks = Object.keys(all); if (ks.length > 200) ks.sort((a, b) => all[a].ts - all[b].ts).slice(0, ks.length - 200).forEach(k => delete all[k]);
    jset('tileInfo', all);
    // patikrintų TUŠČIŲ oazių sąrašas (išvedimui nuo puolimo): su laiku
    let eo = jget('emptyOases', []).filter(o => !(o.x === x && o.y === y) && o.ts && now - o.ts < 3 * 3600000);
    if (info.free && info.total === 0) eo.push({ x, y, ts: now });
    jset('emptyOases', eo.slice(-25));
  }
  function tileCached(x, y, maxMin) { const e = (jget('tileInfo', {}))[x + '|' + y]; return e && Date.now() - e.ts < maxMin * 60000 ? e : null; }
  async function tileFetch(x, y) {
    const j = await api('/api/v1/map/tile-details', { x, y });
    const d = document.createElement('div');
    d.innerHTML = (j && j.html) || '';
    const title = clean((d.querySelector('h1') || {}).textContent || '');
    const ti = d.querySelector('#troop_info');
    const res = { ts: Date.now(), free: /unoccupied|unbesetzt|laisva/i.test(title), animals: [], total: 0 };
    if (ti) for (const tr of ti.querySelectorAll('tr')) {
      const img = tr.querySelector('[class*="u3"], [class*="u40"]');
      const um = img && String(img.className).match(/\bu(3\d|40)\b/);
      const n = parseInt(clean((tr.querySelector('td:nth-child(2), .val') || {}).textContent || '').replace(/\D/g, ''), 10) || 0;
      if (um && n) { res.animals.push({ u: 'u' + um[1], n }); res.total += n; }
    }
    const al = d.querySelector('a[href*="/alliance/"]'), pl = d.querySelector('a[href*="/profile/"]');
    res.ally = clean((al || {}).textContent || '').trim(); res.player = clean((pl || {}).textContent || '').trim();
    const hist = [...d.querySelectorAll('[class*=iReport]')].map(e => ({ ic: +((String(e.className).match(/iReport(\d+)/) || [])[1] || 0), ts: reportTs(clean((e.closest('tr,li,div') || e).textContent || '')) }));
    res.death = hist.find(h => (h.ic === 17 || h.ic === 3) && h.ts && Date.now() - h.ts < 24 * 3600000) || null;
    // visos kaimo kortelėje matomos ataskaitos (ir aljansiečių): laikas, rezultatas (1 – be nuostolių, 2 – su nuostoliais, 3 – pralaimėta) ir grobis/talpa (pvz. 16665/16665)
    res.reps = [...d.querySelectorAll('[class*=iReport]')].map(e => {
      const row = e.closest('tr'), c = row && row.querySelector('[class*=carry]'), m = c && (c.getAttribute('title') || c.getAttribute('alt') || '').match(/(\d+)\s*\/\s*(\d+)/);
      return { ic: +((String(e.className).match(/iReport(\d+)/) || [])[1] || 0), ts: reportTs(clean((row || e).textContent || '')), got: m ? +m[1] : null, cap: m ? +m[2] : null };
    }).filter(r => r.ts).slice(0, 10);
    const th = [...d.querySelectorAll('th')].find(e => /Gyventojų|Population/i.test(e.textContent));
    res.pop = th && th.nextElementSibling ? parseInt(clean(th.nextElementSibling.textContent).replace(/\D/g, ''), 10) || 0 : 0;
    tileStore(x, y, res);
    return res;
  }
  // Žemėlapyje – gyvai; kitur – tik išsaugota kopija (jei jos nėra – klaida, skaitymas laukia apsilankymo žemėlapyje)
  async function tileAnimals(x, y) {
    if (onKarte()) return tileFetch(x, y);
    const c = tileCached(x, y, 240); if (c) return c;
    throw new Error('langelis neperskaitytas žemėlapyje');
  }
  // Atsiranda „žemėlapio žingsnis“: jei langelių kopijos pasenusios (ar reikia naujų oazių skenavimo) – pirma einam į žemėlapį, perskaitom, tada tęsiam (then)
  function needMap(coords, then, maxMin, extra) {
    const miss = coords.filter(c => !tileCached(c[0], c[1], maxMin));
    const scan = extra && extra.scan || null;
    if (!miss.length && !scan) return false;
    const tries = jget('mapTries', {}), now = Date.now();
    const sig = then.name + ':' + miss.map(c => c.join('|')).join(',') + (scan ? ':scan' : '');
    for (const k of Object.keys(tries)) if (now - tries[k] > 3600000) delete tries[k];
    if (now - (tries[sig] || 0) < 3 * 60000) return false;            // ką tik bandyta – nesukti ciklo
    tries[sig] = now; jset('mapTries', tries);
    const first = miss[0] || [scan.x, scan.y];
    jset('mapWant', { coords: miss.slice(0, 20), scan, then });
    startChore('mapCheck', `/karte.php?x=${first[0]}&y=${first[1]}`);
    return true;
  }
  // ---- Žemėlapio apžvalga DALIMIS: vienas apsilankymas žemėlapyje peržiūri tik kelis langus (kaip žmogus, slankiojantis žemėlapiu),
  //      likę langai – kitais apsilankymais. Tarpiniai rezultatai saugomi ('sweep_<vardas>'); pilna apžvalga baigiasi per kelis apsilankymus ----
  // Langų eilė – SPIRALE nuo savo kaimo į išorę, kaimyniniais langais (žmogus slenka žemėlapį gretimais langais, o ne šokinėja)
  function spiralWins(cx, cy, ni, nj, sx, sy, keep) {
    const w = [];
    for (let i = -ni; i <= ni; i++) for (let j = -nj; j <= nj; j++) { const x = cx + i * sx, y = cy + j * sy; if (!keep || keep(i * sx, j * sy)) w.push({ x, y, ring: Math.max(Math.abs(i), Math.abs(j)), a: Math.atan2(j, i) }); }
    return w.sort((p, q) => (p.ring - q.ring) || (p.a - q.a)).map(o => [o.x, o.y]);
  }
  // Žemėlapio langas TAIP, KAIP JĮ SIUNČIA PATS ŽAIDIMAS (patikrinta gyvai tempiant žemėlapį): ignorePositions = jau gautų šio lango langelių ID
  // (ID = (200 − y)·401 + (x + 200); langas x±5, y±4), o ne tuščias sąrašas. Žinomi langeliai – tik šio puslapio įkėlimo ir tik to paties vartotojo (scope).
  const mapKnown = {};
  const tileId = (x, y) => (200 - y) * 401 + (x + 200);
  async function mapWin(px, py, scope) {
    const known = mapKnown[scope] = mapKnown[scope] || new Set();
    const ign = [];
    for (let x = px - 5; x <= px + 5; x++) for (let y = py - 4; y <= py + 4; y++) { const id = tileId(x, y); if (known.has(id)) ign.push(id); }
    const r = await api('/api/v1/map/position', { data: { x: px, y: py, zoomLevel: 1, ignorePositions: ign } });
    for (const t of ((r && r.tiles) || [])) known.add(tileId(t.position.x, t.position.y));
    return r;
  }
  const SWEEP_PER_VISIT = [5, 9];       // langų per vieną apsilankymą
  const SWEEP_GAP = [4, 9];             // min. iki kito apsilankymo, kol apžvalga nebaigta
  async function sweepStep(name, sig, makeWins, handle) {
    let st = jget('sweep_' + name, null);
    if (!st || st.sig !== sig || Date.now() - st.t0 > 24 * 3600000) st = { sig, t0: Date.now(), i: 0, wins: makeWins(), acc: {} };
    const end = Math.min(st.wins.length, st.i + Math.round(rand(...SWEEP_PER_VISIT)));
    while (st.i < end) {
      const [px, py] = st.wins[st.i];
      handle(await mapWin(px, py, 'sweep_' + name + '_' + st.t0), st.acc);
      st.i++; jset('sweep_' + name, st);                                  // klaida po šio langelio – tęsim nuo kito
      if (st.i < end) await sleep(rand(3500, 9000) + (Math.random() < 0.15 ? rand(8000, 20000) : 0));   // kartais ilgiau „pasižiūri“
    }
    const done = st.i >= st.wins.length;
    if (done) jset('sweep_' + name, null);
    return { done, acc: st.acc, left: st.wins.length - st.i, total: st.wins.length };
  }
  // Oazių langeliai aplink kaimą iki r laukelių (tik oazės): pilna apžvalga – dalimis; kol ji nebaigta, naudojama paskutinė pilna kopija (ar dalinis rezultatas).
  // Tikslus oazės būvis vis tiek tikrinamas prieš siunčiant (tile-details žemėlapyje)
  const EO_NEAR_SCAN_MIN = 25;
  async function oasisTiles(v, r, freshMin, gapKey) {
    const c = jget('eiFarCache', null), sameV = !!(c && c.x === v.x && c.y === v.y), same = sameV && c.r >= r;
    if (same && Date.now() - c.ts < freshMin * 60000) return c.tiles;
    // PLĖTIMAS: jei jau turim neseną (≤ 3 val.) kopiją mažesniam spinduliui – skenuojam TIK naują išorinį žiedą (nuo ten, kur baigėm), vidaus neperskenuojam
    const ringFrom = sameV && c.r < r && Date.now() - c.ts < 3 * 3600000 ? c.r : 0;
    const merge = (a, b) => { const seen = new Set(), out = []; for (const t of [...(a || []), ...(b || [])]) { const k = t.position.x + '|' + t.position.y; if (!seen.has(k)) { seen.add(k); out.push(t); } } return out; };
    const sw = await sweepStep('oasis', `${v.x}|${v.y}|${Math.round(r)}|${Math.round(ringFrom)}`, () => {
      return spiralWins(v.x, v.y, 6, 5, 8, 9, (dx, dy) => { const d = Math.hypot(dx, dy); return d <= r + 5 && (!ringFrom || d > ringFrom + 5); });
    }, (pp, a) => {
      a.tiles = a.tiles || []; a.seen = a.seen || {};
      for (const t of (pp.tiles || [])) {
        if (!/\{k\.(fo|bt)\}/.test(t.title || '')) continue;
        const k = t.position.x + '|' + t.position.y; if (a.seen[k]) continue; a.seen[k] = 1;
        a.tiles.push({ position: { x: t.position.x, y: t.position.y }, title: /\{k\.fo\}/.test(t.title) ? '{k.fo}' : '{k.bt}', text: /\{k\.animals\}/.test(String(t.text || '')) ? '{k.animals}' : '' });
      }
    });
    if (sw.done) {
      const out = ringFrom ? merge(c.tiles, sw.acc.tiles) : (sw.acc.tiles || []);
      if (out.length) jset('eiFarCache', { ts: ringFrom ? c.ts : Date.now(), x: v.x, y: v.y, r, tiles: out });   // žiedo atveju laikas lieka vidaus – kad vidus būtų perskenuotas įprastu grafiku
      log(`Oazių žemėlapis: ${sw.total} langų${ringFrom ? ` (tik naujas žiedas ${Math.round(ringFrom)}–${Math.round(r)} lauk.)` : ''} (dalimis), ${out.length} oazių iki ${Math.round(r)} lauk.`);
      return out;
    }
    vset(gapKey, Date.now() + rand(...SWEEP_GAP) * 60000);                // apžvalga nebaigta – netrukus tęsti
    log(`Oazių žemėlapis: peržiūrėta ${sw.total - sw.left}/${sw.total} langų, tęsiu kitą kartą`);
    return ringFrom ? merge(c.tiles, sw.acc.tiles) : (same ? c.tiles : (sw.acc.tiles || []));
  }
  // Išvedimui nuo puolimo reikia šviežio tuščių oazių sąrašo: žemėlapyje (kol puolimo nėra) patikrinam kelias skirtingu atstumu ir įsimenam
  async function keepEmptyList(tiles, v) {
    try {
      const now = Date.now(), fresh = jget('emptyOases', []).filter(o => o.ts && now - o.ts < 60 * 60000);
      if (fresh.length >= 3 || attackInMin() < 60) return;
      const have = new Set(fresh.map(o => o.x + '|' + o.y));
      const c = tiles.filter(t => /\{k\.fo\}/.test(t.title || '') && !/\{k\.animals\}/.test(String(t.text || '')))
        .map(t => ({ x: t.position.x, y: t.position.y, d: Math.hypot(t.position.x - v.x, t.position.y - v.y) }))
        .filter(o => o.d >= 5 && !have.has(o.x + '|' + o.y)).sort((a, b) => a.d - b.d);
      if (!c.length) return;
      const pick = [c[Math.floor(c.length * 0.15)], c[Math.floor(c.length * 0.5)], c[Math.floor(c.length * 0.85)]].filter((o, i, a) => o && a.indexOf(o) === i).slice(0, 3 - fresh.length);
      for (const o of pick) { await sleep(rand(2500, 5500)); await tileFetch(o.x, o.y); }
    } catch (e) {}
  }
  // Naujų tuščių oazių paieška aplink kaimą (map/position langai) – tik žemėlapyje
  async function flScanTiles(sc) {
    const sw = await sweepStep('flScan', `${sc.x}|${sc.y}|${Math.round(sc.maxDist)}`, () => {
      return spiralWins(sc.x, sc.y, 3, 3, 8, 9, (dx, dy) => Math.hypot(dx, dy) <= sc.maxDist + 5);
    }, (pp, a) => {
      a.list = a.list || [];
      for (const t of (pp.tiles || [])) if (/\{k\.fo\}/.test(t.title || '') && !/\{k\.animals\}/.test(String(t.text || ''))) a.list.push({ x: t.position.x, y: t.position.y });
    });
    if (sw.done) { jset('flNewTiles', { ts: Date.now(), did: String(DID), list: sw.acc.list || [] }); GM_setValue('flScanNext', Date.now() + rand(45, 75) * 60000); }
    else GM_setValue('flScanNext', Date.now() + rand(...SWEEP_GAP) * 60000);
  }
  // Savų kaimų gyventojai (juos rodo žemėlapio langelis) – atnaujinami žemėlapyje ne dažniau kaip kas valandą
  async function refreshPops() {
    const c = jget('villPop', null);
    if (c && Date.now() - c.ts < 60 * 60000) return;
    const p = {};
    for (const v of ownVillageList()) {
      if (v.x === null) continue;
      try { await sleep(rand(2500, 5000)); p[v.did] = (await tileFetch(v.x, v.y)).pop; } catch (e) {}
    }
    jset('villPop', { ts: Date.now(), p });
  }
  async function onMapCheck() {
    GM_setValue('chore', '');
    await sleep(rand(2500, 4500));
    const w = jget('mapWant', null); jset('mapWant', null);
    try {
      if (w && w.scan) await flScanTiles(w.scan);
      for (const c of (w && w.coords) || []) { await sleep(rand(2500, 5500)); try { await tileFetch(c[0], c[1]); } catch (e) {} }
      await refreshPops();
    } catch (e) { log('Žemėlapio žingsnio klaida:', e && e.message); }
    const th = w && w.then;
    if (th && th.name) return startChore(th.name, th.url);
    finishChore();
  }
  const oasisSay = msg => { GM_setValue('oasisNote', hhmm(Date.now()) + ' ' + msg.replace(/^oazės:\s*/, '')); setStatus(msg); };
  async function onMap() {
    if (!chorePending('oasisScan')) return;
    GM_setValue('chore', '');
    const mode = GM_getValue('oasisMode', 'on');
    await sleep(rand(3000, 7000));
    const v = villageXY() || vget('xy', null);
    const health = GM_getValue('heroHealth', 0), attack = GM_getValue('heroAttack', 0);
    if (!v) { oasisSay('oazės: nežinau kaimo koordinačių'); return finishChore(); }
    if (!attack || Date.now() - (GM_getValue('heroHealthTs', 0) || 0) > HEALTH_FRESH_MIN * 60000) {
      oasisSay('oazės: pirma pažiūrėsiu hero sveikatą');
      GM_setValue('oasisAfterAttr', Date.now());
      startChore('heroAttrs', '/hero/attributes');
      return;
    }
    if (GM_getValue('cagesDirty', 0)) { oasisSay('pažiūrėsiu, kiek narvų turiu'); startChore('cageCheck', '/hero/inventory'); return; }
    if (health < OINTMENT_BELOW && (GM_getValue('ointBag', 0) || 0) > 0 && mode === 'on') {
      oasisSay(`oazės: sveikata ${Math.round(health)}% – naudosiu tepalą`);
      startChore('ointUse', '/hero/inventory');
      return;
    }
    if (health < hc().oasisMin && !(GM_getValue('cagesOn', false))) { GM_setValue('oasisNoneTs', Date.now()); oasisSay(`oazės: hero sveikata ${Math.round(health)}% – ilsisi`); return finishChore(); }
    try {
      // Paieškos centras: pirmiausia aplink kaimą; jei nieko – pamažu toliau (atsitiktinė kryptis)
      const ring = GM_getValue('oasisRing', 0) || 0;     // rodyklė į langų sąrašą (0 = pradžia, nuo kaimo)
      // Visi žemėlapio langai (~9×11 laukelių) iki OASIS_MAX_DIST, surikiuoti nuo artimiausio; kas skenavimą – kiti OASIS_WINDOWS_PER_SCAN langai
      const allWin = [];
      for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) { const dx = i * 8, dy = j * 9; if (Math.hypot(dx, dy) <= heroReach()) allWin.push([v.x + dx, v.y + dy, Math.hypot(dx, dy)]); }
      allWin.sort((a, b) => a[2] - b[2]);
      const startW = ring >= allWin.length ? 0 : ring;
      const centers = allWin.slice(startW, startW + OASIS_WINDOWS_PER_SCAN).map(w => [w[0], w[1]]);
      const nextRing = startW + OASIS_WINDOWS_PER_SCAN;
      const seenT = new Set(), allTiles = [], scanScope = 'scan_' + Date.now();
      for (const [px, py] of centers) {
        try {
          const pp = await mapWin(px, py, scanScope);
          for (const t of (pp.tiles || [])) { const k = t.position.x + '|' + t.position.y; if (!seenT.has(k)) { seenT.add(k); allTiles.push(t); } }
        } catch (e) {}
        await sleep(rand(3500, 9000));
      }
      const pos = { tiles: allTiles };
      const cache = jget('oasisCache', {});
      const now = Date.now();
      const cands = (pos.tiles || []).filter(t => /\{k\.fo\}/.test(t.title || '')).map(t => {
        const has = /\{k\.animals\}/.test(String(t.text || ''));            // žemėlapis pažymi, ar oazėje yra gyvūnų
        const dist = Math.hypot(t.position.x - v.x, t.position.y - v.y);
        return { x: t.position.x, y: t.position.y, has, dist };
      }).filter(c => c.has && c.dist <= heroReach() && !(cache[c.x + '|' + c.y] > now))
        .sort((a, b) => a.dist - b.dist).slice(0, OASIS_DETAILS_PER_SCAN);
      let best = null, bestCage = null;
      const cagesOn = GM_getValue('cagesOn', false);
      const eqC = GM_getValue('cagesEq', 0) || 0, avail = (GM_getValue('cagesBag', 0) || 0) + eqC;
      if (cagesOn && avail === 0) log('Narvai įjungti, bet narvų skaičius 0 – narvų taikinių nerinksiu');
      for (const c of cands) {
        await sleep(rand(1500, 4500));
        const info = await tileAnimals(c.x, c.y);
        if (!info.free) { cache[c.x + '|' + c.y] = now + 12 * 3600000; continue; }    // užimta kito žaidėjo – nelieti
        if (info.total === 0) { cache[c.x + '|' + c.y] = now + rand(60, 120) * 60000; log(`Oazė ${c.x}|${c.y}: tuščia – nieko neduotų, praleidžiu`); continue; }   // tuščia oazė nieko neduoda (patikrinta)
        let def = 10, xp = 0, dI = 0, dC = 0;
        for (const a of info.animals) { const st = ANIMALS[a.u]; if (!st) { def = Infinity; break; } def += a.n * Math.max(st.d[0], st.d[1]); dI += a.n * st.d[0]; dC += a.n * st.d[1]; xp += a.n * st.up; }
        // Gynyba pagal puolėjų sudėtį (kaip žaidimas): pėstininkų puolimo dalis × gynyba nuo pėstininkų + raitelių dalis × gynyba nuo raitelių.
        // Herojus su žirgu – raitelis (simuliatorius: herojus + 25 EI prieš 17 žiurkių, 11 vorų, 6 šernus → gynyba 988 = gynyba nuo raitelių)
        const defFor = (ai, ac) => !isFinite(def) ? Infinity : (10 + (dI * ai + dC * ac) / Math.max(1, ai + ac)) * OASIS_SAFETY;
        // Narvų taikinys: oazėje TIK stiprūs gyvūnai – sugaunami be kovos
        const weakN = info.animals.filter(a => !CAGE_ANIMALS.includes(a.u)).reduce((p, a) => p + a.n, 0);
        if (cagesOn && avail > 0 && info.animals.length && weakN <= CAGE_WEAK_MAX) {
          // gaudoma nuo silpniausių: surikiuojam pagal rūšies numerį ir imame pirmus `need`
          const order = info.animals.slice().sort((p, q) => parseInt(p.u.slice(1), 10) - parseInt(q.u.slice(1), 10));
          const need = Math.min(info.total, avail);
          const caught = []; for (const a of order) for (let k = 0; k < a.n && caught.length < need; k++) caught.push(a.u);
          const strongCaught = caught.filter(u => CAGE_ANIMALS.includes(u)).length;
          if (strongCaught >= Math.min(CAGE_MIN_STRONG, info.total - weakN) && strongCaught > 0) {
            const cval = caught.reduce((p, u) => p + Math.max(...ANIMALS[u].d), 0) / (1 + c.dist / 10);
            const desc = info.animals.map(a => ANIMALS[a.u].n + '×' + a.n).join(', ');
            log(`Oazė ${c.x}|${c.y}: tinka narvams (${desc}), narvų ${need}, stiprių sugautų ${strongCaught}`);
            GM_setValue('oasisNote', hhmm(Date.now()) + ` narvams tinka ${c.x}|${c.y} (${desc})`);
            if (!bestCage || cval > bestCage.cval) bestCage = { x: c.x, y: c.y, need, cval, desc };
            if (weakN === 0) continue;                                   // vien stiprūs – plėšti vis tiek neapsimoka
          }
        }
        def *= OASIS_SAFETY;
        const raid = info.total === 0;
        // Su herojumi gali eiti Imperatoriaus raiteliai: visa jėga didesnė → mažesni nuostoliai ir herojui, ir jiems.
        // Nuostolio % taikomas kiekvienam kariui: žuvusių EI ≈ n × nuostolis. Perrenkami visi n – imamas DIDŽIAUSIAS n, kai nežūsta nė vienas
        // (daugiau grobio, mažiau žalos herojui); jei taip neišeina, o vienas herojus netinka – leidžiama žūti ne daugiau kaip OASIS_EI_MAX_DEATHS.
        const eiAvail = Math.min(GM_getValue('eiHome', 0) || 0, OASIS_EI_MAX);
        const hA = HERO_MOUNTED ? [0, attack] : [attack, 0];                 // herojaus puolimas: [pėstininkų, raitelių]
        const dEI = n => defFor(hA[0], hA[1] + n * EI_ATTACK);                // herojus + n EI
        const rawFor = n => predictLoss(dEI(n), attack + n * EI_ATTACK, true);
        // Savikalibracija mažina prognozę tik lengvose kovose (x < 0,5): ji skaičiuota iš lengvų kovų, sunkioms netinka (18:30 žuvo herojus)
        const xFor = n => Math.pow(dEI(n) / (attack + n * EI_ATTACK), 1.5);
        const lossFor = n => Math.min(999, rawFor(n) * (xFor(n) >= 0.5 ? Math.max(1, calK()) : calK()));
        const deathsFor = n => Math.round(n * lossFor(n) / 100);
        // Kai gyvūnų gynyba (be atsargos) ≥ mūsų puolimo – plėšimą pralaimim: herojus netenka ~60 %+ sveikatos, EI žūsta – niekada nesiunčiam
        const winsFor = n => dEI(n) / OASIS_SAFETY < attack + n * EI_ATTACK;
        const okFor = n => { const l = lossFor(n); return winsFor(n) && health >= hc().oasisMin && l <= hc().oasisMaxLoss && health - l >= hc().oasisKeep; };
        // Kiek EI siųsti: didžiausia NAUDA = premija už nukautus gyvūnus − žuvę EI − herojaus sveikata (1 % = hc().hpValue resursų).
        // Herojaus sveikata – riboto greičio išteklius: geriau prarasti 1 EI ir saugoti herojų (pvz. 25 EI: −1 EI, herojui −3 %; 5 EI: 0 EI, herojui −9 %)
        // sveikatos kaina priklauso nuo dabartinės sveikatos: ~100 % – atsistatymas švaistomas (pigu), ~50 % – brangu
        const hpEff = hc().hpValue * Math.max(0.3, Math.min(1.5, (100 - health) / 50 + 0.3));
        const hpSel = hc().hpValue * Math.max(1, Math.min(1.5, (100 - health) / 50 + 0.3));   // kiek EI siųsti – herojaus sveikata visada brangi (ne pigiau už nustatymą)
        const valFor = n => OASIS_BONUS_PER_UP * xp / (1 + xFor(n)) - deathsFor(n) * UNIT_COST_R.t5 - lossFor(n) * hpSel - n * EI_BUSY_COST;   // kiekvienas EI užimtas – negali plėšti kitur
        let nEI = 0, bestV = -Infinity;
        for (let n = 0; n <= eiAvail; n++) if (okFor(n) && deathsFor(n) <= OASIS_EI_MAX_DEATHS) { const v = valFor(n); if (v > bestV) { bestV = v; nEI = n; } }
        let loss = lossFor(nEI);      // laisvą oazę žaidimas leidžia tik plėšti (patikrinta)
        let ok = okFor(nEI), army = null;
        // ARMIJA: herojus + visi EI + imperionai + legionieriai (artimoms oazėms) – mažesnis nuostolis kiekvienam, daugiau nukautų (XP, premija)
        if (OASIS_ARMY) {
          const ih = jget('infHome', {}) || {};
          const units = { t5: eiAvail, t3: HERO_ARMY_INFANTRY && travelSec(c.dist, 7, { hero: 1 }) / 60 <= ARMY_MAX_MIN ? (ih.t3 || 0) : 0, t1: HERO_ARMY_INFANTRY && emptyRaidIdle() && travelSec(c.dist, 6, { hero: 1 }) / 60 <= ARMY_MAX_MIN ? (ih.t1 || 0) : 0 };   // v22.36: su herojumi – batai po 20 lauk.   // lėti pėstininkai – tik iki ARMY_MAX_MIN kelio
          if (units.t3 + units.t1 > 0) {
            const att = attack + Object.entries(units).reduce((a2, [u, n]) => a2 + n * UNIT_ATT_R[u], 0);
            const defA = defFor(hA[0] + units.t1 * UNIT_ATT_R.t1 + units.t3 * UNIT_ATT_R.t3, hA[1] + units.t5 * UNIT_ATT_R.t5);   // pėstininkų ir raitelių dalys
            const xA = Math.pow(defA / att, 1.5);
            const lossA = Math.min(999, predictLoss(defA, att, true) * (xA >= 0.5 ? Math.max(1, calK()) : calK()));
            const deaths = Object.fromEntries(Object.entries(units).map(([u, n]) => [u, Math.round(n * lossA / 100)]));
            const lostRes = Object.entries(deaths).reduce((a2, [u, d2]) => a2 + d2 * UNIT_COST_R[u], 0);
            const xp0 = Math.pow((defA / OASIS_SAFETY) / att, 1.5), killedA = 1 / (1 + xp0);
            const bonus = OASIS_BONUS_PER_UP * xp * killedA, profit = bonus - lostRes;
            const carryA = (units.t5 - deaths.t5) * 100 + (units.t3 - deaths.t3 + units.t1 - deaths.t1) * 50, stockA = Math.min(OASIS_STOCK_MAX, Math.max(OASIS_STOCK_GUESS, OASIS_STOCK_PER_ANIMAL * (info.total || 0)));
            const gainA = Math.min(carryA, stockA) + bonus - lostRes;      // numatomas pelnas: grobis (≤ oazės atsargos) + premija − žuvę kariai
            const roundHA = armyRoundH(c.dist, units.t1, units.t3);
            // ≥ ARMY_MIN_PROFIT – pirmenybinė oazė; ARMY_LOW_PROFIT…ARMY_MIN_PROFIT – rezervas (tik netoli, žr. ARMY_LOW_MAX_H); žemiau – ne
            const okA = defA / OASIS_SAFETY < att && health >= hc().oasisMin && lossA <= hc().oasisMaxLoss && health - lossA >= hc().oasisKeep && profit >= 0 && (gainA >= ARMY_MIN_PROFIT || (gainA >= ARMY_LOW_PROFIT && roundHA <= ARMY_LOW_MAX_H));
            log(`Oazė ${c.x}|${c.y}: ARMIJA (EI ${units.t5}, imperionų ${units.t3}, legionierių ${units.t1}) – herojui −${Math.round(lossA)} sv., žus ${JSON.stringify(deaths)} (${lostRes} res.), premija ~${Math.round(bonus)}, pelnas ~${Math.round(gainA)} (${gainA >= ARMY_MIN_PROFIT ? 'pirmenybinė' : `rezervas ≥ ${ARMY_LOW_PROFIT}, kelionė ≤ ${ARMY_LOW_MAX_H} val.`}) → ${okA ? 'TINKA' : 'netinka'}`);
            // PELNAS = grobis (≤ oazės atsargų) + premija už gyvūnus − žuvę kariai (herojaus sveikata – atskirai, jos vertė hpValue). Vertinam abu variantus (su EI ir su visa armija) tuo pačiu pelnu
            const lootE = Math.min(nEI * 100, stockA), valE = valFor(nEI) + lootE;
            const valA = gainA - lossA * hpSel;
            // Mažo pelno armija (< ARMY_MIN_PROFIT) pakeičia „herojus + EI“ variantą tik jei pastarasis netinka (kitaip legionierių neviliojam dėl smulkmenų)
            if (okA && (!ok || (valA > valE && gainA >= ARMY_MIN_PROFIT))) { army = { units, deaths, lostRes, bonus, gain: gainA, raw: predictLoss(defA, att, true) }; loss = lossA; ok = true; nEI = units.t5; }
          }
        }
        const xr = Math.pow(dEI(nEI) / (attack + nEI * EI_ATTACK), 1.5);
        const killed = 1 / (1 + xr);                                       // plėšime nukaunama dalis gyvūnų
        // OAZĖS PASIRINKIMAS pagal NAUDĄ: premija už gyvūnus − žuvę kariai − HEROJAUS SVEIKATA (1 % = hpValue). Pvz. ta pati premija, bet −5 % vietoj −15 % – renkamės −5 %.
        const lostTroops = army ? army.lostRes : deathsFor(nEI) * UNIT_COST_R.t5;
        // Pelnas oazės pasirinkimui: grobis + premija − žuvę kariai − herojaus sveikata. ARMIJAI renkama oazė su didžiausiu pelnu, bet atsižvelgiant į kelionės laiką (žr. žemiau); vien herojui / EI – kaip anksčiau
        const stockE = Math.min(OASIS_STOCK_MAX, Math.max(OASIS_STOCK_GUESS, OASIS_STOCK_PER_ANIMAL * (info.total || 0)));
        const net = army ? army.gain - loss * hpEff : OASIS_BONUS_PER_UP * xp * killed + Math.min(nEI * 100, stockE) - lostTroops - loss * hpEff;
        // Armija užimta visą kelionę: balas = pelnas / (1 + kelionės pirmyn-atgal val.) – 1 val. kelio lygu pusė vertės, 2 val. – trečdalis (lėčiausias kareivis lemia greitį)
        const roundH = army ? armyRoundH(c.dist, army.units.t1, army.units.t3) : 0;
        const score = army ? net / (1 + roundH) : net >= 0 ? net / (1 + c.dist / 8) : net * (1 + c.dist / 8);   // tolimesnės – mažiau vertos
        log(`Oazė ${c.x}|${c.y}: gyvūnų ${info.total}, gynyba ~${Math.round(dEI(nEI))}, ${nEI ? `+${nEI} EI (žus ~${deathsFor(nEI)}), ` : ''}prognozė −${loss > 100 ? '∞' : Math.round(loss)} sv., nauda ~${Math.round(net)} ${ok ? 'TINKA' : 'netinka'}`);
        if (!ok) { cache[c.x + '|' + c.y] = now + (loss > hc().oasisMaxLoss ? rand(25, 50) : rand(15, 30)) * 60000; continue; }
        if (net < 0) { log(`Oazė ${c.x}|${c.y}: herojaus sveikata (−${Math.round(loss)} %) brangesnė už naudą – praleidžiu`); cache[c.x + '|' + c.y] = now + rand(20, 40) * 60000; continue; }
        if (xp < OASIS_MIN_XP) { log(`Oazė ${c.x}|${c.y}: per menka (vertė ${xp}) – praleidžiu`); cache[c.x + '|' + c.y] = now + rand(60, 120) * 60000; continue; }   // per stipri – ilgiau; tik sveikatos trūksta – trumpiau
        const tier = army && army.gain < ARMY_MIN_PROFIT ? 0 : 1;      // rezervinė (mažo pelno) armija – tik jei nėra pirmenybinių
        if (!best || tier > best.tier || (tier === best.tier && score > best.score)) best = { ...c, tier, raid, loss, score, total: info.total, ei: nEI, eiDead: army ? army.deaths.t5 : nEI ? deathsFor(nEI) : 0, raw: army ? army.raw : rawFor(nEI), inf: army ? { t3: army.units.t3, t1: army.units.t1 } : null, army };
      }
      jset('oasisCache', cache);
      if (bestCage && heroAtHome()) {
        if (mode !== 'on') { oasisSay(`BANDYMAS: narvai ${bestCage.need} → ${bestCage.x}|${bestCage.y} (${bestCage.desc})`); return later(rand(20, 40), () => finishChore()); }
        cache[bestCage.x + '|' + bestCage.y] = now + rand(60, 120) * 60000;
        jset('oasisCache', cache);
        jset('oasisTarget', { x: bestCage.x, y: bestCage.y, raid: true, loss: 0, cage: bestCage.need });
        if (bestCage.need > eqC) { oasisSay(`narvai: uždedu ${bestCage.need - eqC} ir gaudysiu ${bestCage.desc} ${bestCage.x}|${bestCage.y}`); startChore('cageEquip', '/hero/inventory'); }
        else { oasisSay(`narvai: gaudysiu ${bestCage.desc} ${bestCage.x}|${bestCage.y}`); GM_setValue('cagesDirty', 1); startChore('oasisSend', `/build.php?gid=16&tt=2&x=${bestCage.x}&y=${bestCage.y}`); }
        return;
      }
      if (eqC > 0) { GM_setValue('oasisNoneTs', Date.now()); oasisSay(`uždėta narvų: ${eqC} – paprastų plėšimų nedarau (sugautų silpnus gyvūnus), laukiu tinkamos oazės`); return finishChore(); }
      if (!best) {
        const cycleDone = nextRing >= allWin.length;
        GM_setValue('oasisRing', cycleDone ? 0 : nextRing);
        GM_setValue('oasisNoneTs', Date.now());
        GM_setValue('advNext', 0); GM_setValue('advBadgeNext', 0);      // oazių nėra – herojus iškart tikrina nuotykius
        if (!cycleDone) GM_setValue('oasisNext', Date.now() + rand(...OASIS_NEXT_WIN) * 60000);   // tęsti toliau netrukus
        else GM_setValue('oasisNext', Date.now() + rand(...OASIS_EMPTY_WAIT) * 60000);          // visa zona tuščia – gyvūnai atsiras negreit
        const far = Math.round(allWin[Math.min(nextRing, allWin.length) - 1][2]);
        oasisSay(cycleDone ? `oazės: visa zona iki ${Math.round(heroReach())} laukelių peržiūrėta – tinkamų nėra, pradėsiu iš naujo` : `oazės: iki ~${far} laukelių tinkamų nėra – netrukus žiūriu toliau`);
        return finishChore();
      }
      GM_setValue('oasisRing', 0);
      const what = best.raid ? 'plėšti (tuščia)' : `pulti (${best.total} gyv.)`;
      const protectedNow = /beginner.?s protection|naujoko apsaug/i.test(document.body.innerText);
      if (mode !== 'on' || (OASIS_RESPECT_PROTECTION && protectedNow)) {
        oasisSay(`BANDYMAS: būtų ${what} ${best.x}|${best.y}, nuostolis ~${Math.round(best.loss)} sv.` + (mode === 'on' ? ' (dar apsauga)' : ''));
        log('Oazių BANDYMAS – nesiunčiu:', best);
        return later(rand(20, 40), () => finishChore());
      }
      cache[best.x + '|' + best.y] = now + rand(90, 180) * 60000;
      jset('oasisCache', cache);
      jset('oasisTarget', { x: best.x, y: best.y, raid: best.raid, loss: best.loss, raw: best.raw || 0, ei: best.ei || 0, inf: best.inf || null, total: best.total || 0 });
      GM_setValue('heroHealth', Math.max(0, health - best.loss));     // kol neperskaityta iš naujo – skaičiuojam su numatomu nuostoliu
      oasisSay(`oazės: ${what} ${best.x}|${best.y}` + (best.army ? ` su ARMIJA (EI ${best.army.units.t5}, imper. ${best.army.units.t3}, legion. ${best.army.units.t1}; žus ~${best.army.lostRes} res., premija ~${Math.round(best.army.bonus)})` : best.ei ? ` su ${best.ei} EI (žus ~${best.eiDead})` : '') + `, nuostolis ~${Math.round(best.loss)} sv.`);
      startChore('oasisSend', `/build.php?gid=16&tt=2&x=${best.x}&y=${best.y}`);
    } catch (e) {
      log('Oazių klaida:', e && e.message);
      oasisSay('oazės: klaida skaitant žemėlapį – praleidžiu');
      finishChore();
    }
  }
  // Susibūrimo vieta: užpildyti herojų, pasirinkti puolimą/plėšimą, patvirtinti
  async function onRally() {
    const setV = (el, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
    if (chorePending('oasisSend')) {
      GM_setValue('chore', '');
      await sleep(rand(2500, 6000));
      if (waveHold(DID)) { log('Oazės siuntimas atšauktas: bangos karių rezervas'); setStatus('bangos rezervas – oazės siuntimas atšauktas'); return finishChore(); }
      const t = jget('oasisTarget', null);
      const hero = document.querySelector('input[name="troop[t11]"]');
      const radio = [3, 4].map(v => document.querySelector(`input[name=eventType][value="${v}"]`)).find(r => r && !r.disabled);
      const ok = document.querySelector('form button[name=ok], form button[type=submit]');
      if (!t || !hero || !radio || !ok || hero.disabled) { setStatus(hero && hero.disabled ? 'oazės: herojaus šiame kaime nėra – kitą kartą siųsiu iš jo kaimo' : 'oazės: siuntimo forma kitokia – nesiunčiu'); if (hero && hero.disabled && GM_getValue('heroHomeDid', '') === String(DID)) GM_setValue('heroHomeDid', ''); GM_setValue('oasisNext', 0); return finishChore(); }
      setV(hero, '1');
      await sleep(rand(600, 1500));
      if (t.ei > 0) {
        const eiIn = document.querySelector('input[name="troop[t5]"]');
        if (!eiIn || eiIn.disabled) { setStatus('oazės: EI namie nebėra – perskaičiuosiu'); GM_setValue('oasisNext', 0); return finishChore(); }
        setV(eiIn, String(t.ei));
        await sleep(rand(500, 1200));
      }
      if (t.inf) for (const u of ['t3', 't1']) {                          // armija: pėstininkai (tiek, kiek tikrai namie)
        const n = t.inf[u] || 0; if (!n) continue;
        const inp = document.querySelector(`input[name="troop[${u}]"]`); if (!inp || inp.disabled) continue;
        const avail = parseInt(clean((inp.closest('td') || inp.parentElement).textContent).replace(/[^\d]/g, ''), 10) || 0;
        if (avail) { setV(inp, String(Math.min(n, avail))); await sleep(rand(400, 1000)); }
      }
      hClick(radio);
      await sleep(rand(700, 1800));
      GM_setValue('chore', 'oasisConfirm'); GM_setValue('choreTs', Date.now()); GM_setValue('navTs', Date.now());
      hClick(ok);
      return;
    }
    if (chorePending('oasisDone')) {
      GM_setValue('chore', '');
      await sleep(rand(1500, 3000));
      const t = jget('oasisTarget', null);
      const away = [...document.querySelectorAll('.heroStatus .heroHome')].every(x => x.classList.contains('hide'));
      if (away) { log('Hero išsiųstas į oazę', t); GM_setValue('oasisNote', hhmm(Date.now()) + ` išsiųstas ${t ? t.x + '|' + t.y : ''}`); setStatus(`hero išsiųstas į oazę ${t ? t.x + '|' + t.y : ''}`); }
      else { setStatus('oazės: siuntimas nepavyko (hero namie) – oazės sustabdytos 2 val.'); GM_setValue('oasisNext', Date.now() + 2 * 3600 * 1000); }
      return finishChore();
    }
    if (chorePending('oasisConfirm')) {
      GM_setValue('chore', '');
      await sleep(rand(2500, 5000));
      // Patvirtinimo puslapyje yra „Edit“, „Wave Builder“ ir „Confirm“ – spausti tik „Confirm“
      const vis = [...document.querySelectorAll('form button, button')].filter(b => b.offsetParent && !b.disabled);
      let btn = vis.find(b => /^\s*(confirm|bestätigen|patvirtinti)\s*$/i.test(b.textContent));
      if (!btn) {
        const cand = vis.filter(b => /green/.test(b.className) && !/edit|wave|back|cancel|atgal|zurück|bearbeiten|redaguoti|keisti|taisyti|bang|builder/i.test(b.textContent));
        if (cand.length === 1) btn = cand[0];                                  // lietuviškas tekstas neįvardytas – imame tik jei vienas tinkamas žalias mygtukas
        else { log('Patvirtinimo mygtukai:', vis.map(b => clean(b.textContent).trim() + '|' + String(b.className).slice(0, 25)).join(' ; ')); }
      }
      if (!btn) { setStatus('oazės: patvirtinimo mygtuko nerasta – nesiunčiu'); return finishChore(); }
      GM_setValue('chore', 'oasisDone'); GM_setValue('choreTs', Date.now()); GM_setValue('navTs', Date.now());
      GM_setValue('lastTrip', 'oasis'); heroAttackSent();
      { const tt = jget('oasisTarget', null); if (tt) jset('oasisBefore', { x: tt.x, y: tt.y, h: GM_getValue('heroHealth', 0) || 0, pred: tt.loss || 0, raw: tt.raw || 0, ei: tt.ei || 0, total: tt.total || 0, ts: Date.now() }); }
      hClick(btn);
      const t = jget('oasisTarget', null);
      await sleep(rand(4000, 6000));                // jei puslapis persikrovė – šis kodas nebevykdomas, tęsia 'oasisDone'
      GM_setValue('chore', '');
      if (![...document.querySelectorAll('.heroStatus .heroHome')].every(x => x.classList.contains('hide'))) {
        log('Hero vis dar namie – siuntimas nepavyko');
        setStatus('oazės: siuntimas nepavyko (hero namie) – oazės sustabdytos 2 val.');
        GM_setValue('oasisNext', Date.now() + 2 * 3600 * 1000);
        return finishChore();
      }
      log('Hero išsiųstas į oazę', t);
      setStatus(`hero išsiųstas į oazę ${t ? t.x + '|' + t.y : ''}`);
      await sleep(rand(2000, 3500));
      return finishChore();
    }
  }

  function onHero() {
    const p = PATHN(location.pathname);
    later(rand(2, 4), heroGearRead);                                       // v22.36: herojaus greičio daiktai (vėliavėlė, žirgas, batai)
    if (p.includes('inventory')) {
      if (chorePending('helmEquip')) return onHelmEquip();
      if (chorePending('helmBack')) return onHelmBack();
      if (chorePending('cageEquip')) return onCageEquip();
      if (chorePending('cageCheck')) return onCageCheck();
      if (chorePending('ointUse')) return onOintUse();
      later(3, readCages); later(3, helmReadInv);
      return onInventory();
    }
    if (p.includes('attributes')) return onAttributes();
    if (p.includes('adventure')) return onAdventures();
  }

  const buildHandled = (now = Date.now()) => document.querySelectorAll('.buildingList ul li').length >= qCap() || now - (vget('bIdleTs', 0) || 0) < 10 * 60000 || !GM_getValue('buildOn', true) || emergOn();
  async function onDorf1() {
    noteHeroHome();
    try { bDueMark(); } catch (e) {}                                       // v21.99: kada baigsis šio kaimo statyba (+ vėlavimo statistika)
    if (nightArmyNow() && nightArmyStep()) return;                         // v22.11: nakties kariai – tik HAMMER / OFF kaimai, tik kariai
    try { const vl = jget('vLast', {}); vl[DID] = Date.now(); jset('vLast', vl); } catch (e) {}      // kada šis kaimas paskutinį kartą buvo „aplankytas“ (žr. kaimų apsaugą žemiau)
    indicatorScan();                                                      // kaimų sąrašo ženklas → „laikas nežinomas“ (attackGoto nueis pasižiūrėti)
    try { if (await attackGoto()) return; } catch (e) {}
    // Naktis: 1 fazė (laiko perskaitymas, gynėjų pastiprinimas) baigta – „vėl einu miegoti“; 2 fazei pažadins sargybos langas (atvykimas − NIGHT_DEF_BEFORE_MIN)
    if ((GM_getValue('defUntil', 0) || 0) > Date.now() && (() => { const ex = jget('incomingExact', {}) || {}, inc = jget('incoming', {}) || {}; return Object.keys(ex).some(d => ex[d] && (inc[d] || 0) > Date.now()); })()) { GM_setValue('defUntil', 0); log('Naktis: puolimo laikas žinomas, gynyba suplanuota – grįžtu miegoti iki sargybos lango'); }
    try { if (await returnHelpCheck()) return; } catch (e) {}
    if (dumpCheck()) return;
    if (await dodgeCheck()) return;
    if (preNightStep()) return;                                           // v22.78: prieš nakties pauzę – kariai iš visų resursų visuose kaimuose
    if (inPause()) { const nap = pauseNap(); setStatus(NIGHT_GLANCE ? `nakties pauzė (kas ~${PAUSE_GLANCE[0]}–${PAUSE_GLANCE[1]} min. žvilgteliu į kaimus)` : 'nakties pauzė – miegu'); return later(nap.sec, () => { GM_setValue('navTs', Date.now()); navTo(nap.url); }); }
    if (breakCheck()) return;
    // v23.05: fono skaitymai LAUKIAMI (await) – su žmogišku tempu (2,5–6 s tarp puslapių) jie trunka 20–60 s; anksčiau paleisti „šalia“ nutrūkdavo, kai skriptas pereidavo į kitą puslapį
    try { if (plusStatsDue()) { setStatus('skaitau Plus apžvalgą (fone)'); await plusStatsScan(); } } catch (e) {}   // v22.86: Plus apžvalga (aktyvaus kaimo nekeičia)
    try { if (diploDue()) { setStatus('tikrinu aljansų diplomatiją (fone)'); await diploScan(); } } catch (e) {}   // v23.12
    try { if (plStatsDue()) { setStatus('skaitau žaidėjų statistiką (fone)'); await plStatsScan(); } } catch (e) {}   // v22.99: dideli žaidėjai (kas 10–14 val.)
    try { if (!emergOn() && newvDonate()) return; } catch (e) {}                       // naujo kaimo spurtas: šis kaimas remia naująjį
    { const w = warmCheck();                                               // atsigavimas po ilgos tylos
      if (w > 0) { setStatus(`atsigaunu po pertraukos – kitas veiksmas po ${Math.round(w)} s`); return later(w + rand(2, 12), () => { navTo('/dorf1.php'); }); } }
    // KAIMŲ APSAUGA: šalutiniai darbai (ataskaitos, šventė, užduotys…) šiame kaime neturi badinti kito. Gyvai 21:58–23:26 skriptas valandą sėdėjo pirmame kaime, o antrame
    // (kariai, karžygys, reidai, oazės) niekas nevyko, nes darbų eilė šiame kaime niekada nepasiekdavo „pasirinkti kitą kaimą“. Dabar: kitas kaimas nelankytas ilgiau nei 1,5 × VISIT_MAX_MIN – einam ten.
    try {
      const vl = jget('vLast', {}), nowT = Date.now();
      const late = allVillages().filter(v => v !== DID).map(v => ({ v, age: nowT - (vl[v] || 0), lim: visitMax(v) * (smallVil(v) || builtVil(v) ? 1 : 1.5) * 60000 })).filter(x => x.age > x.lim).sort((a, b) => b.age - a.age)[0];
      // NIEKADA vidury darbo: kol vyksta darbas (GM „chore“: žemėlapis → siuntimas → patvirtinimas) ar reidų serija (raidBurst, 4 min. po paskutinio siuntimo) – nekeliaujam,
      // kitaip dalis karių išeitų, o kita dalis liktų ir miegotų kitame kaime. Tik TARPE tarp baigto darbo ir kito (dorf1 be laukiančio darbo).
      const midWork = (!!GM_getValue('chore', '') && nowT - (GM_getValue('choreTs', 0) || 0) < 120000) || nowT < (vget('raidBurst', 0) || 0);
      // v23.02: STATYBOS PIRMIAU NEI „NELANKYTAS KAIMAS“. Gyvai: 15 kaimų ratas trunka ilgiau nei 45 min., todėl visada būdavo kažkuris „nelankytas“ kaimas,
      //  ir šuolis į jį įvykdavo dorf1 ANKSČIAU nei statybų sprendimas – B, D, E, H nestatė 5–7 paras, nors resursų buvo. Dabar išeinam tik tada, kai šiame kaime
      //  statybų eilė pilna ARBA per šį apsilankymą jau nuspręsta, kad statyti nėra ką (bIdleTs per paskutines 10 min.), arba statybos išjungtos.
      const bHandled = buildHandled(nowT);
      if (late && bHandled && !midWork && !choreStarvedNow() && attackInMin() >= 30 && nowT - (GM_getValue('vSwitchTs', 0) || 0) > 2 * 60000) {
        GM_setValue('vSwitchTs', nowT);
        log(`Kaimas #${late.v} nelankytas ${vl[late.v] ? Math.round(late.age / 60000) + ' min.' : 'nuo paleidimo'} – einu ten (darbai šiame kaime nebadins kito)`);
        setStatus('einu į kitą kaimą (nelankytas)');
        return later(rand(3, 12), () => navTo(`/dorf1.php?newdid=${late.v}`));
      }
    } catch (e) {}
    if (emergOn()) {                                                       // v22.26: AVARINIS – jokių statybų; puolimų stebėjimas (aukščiau), kariai, likutis į HAMMER, reidai
      vset('bIdleTs', Date.now());
      if (emergStep()) return;
      const m = Math.max(0, Math.round(((GM_getValue('emergUntil', 0) || 0) - Date.now()) / 60000));
      setStatus(`🚨 AVARINIS (liko ${Math.floor(m / 60)} val. ${m % 60} min.): statybos stovi – kariai, reidai, puolimų stebėjimas`);
      return scheduleNext(rand(60, 150));
    }
    try { postSupplyNeed(); } catch (e) {}                             // pažymėti trūkumą anksti – dar prieš šalutinius darbus
    if (Date.now() - ((jget('troopCnts', {})[DID] || {}).ts || 0) > 15 * 60000) ownedTroops(30);   // karių suvestinei (iš atidarytos susibūrimo vietos; sena – įrašoma į lankytinų eilę)
    // KARO REŽIMAS: statybų nėra – tik kariai, reidai, turgus ir t. t. IŠIMTIS: grūdų balansas žemas/neigiamas – keliami TIK grūdų laukai (kad kariai nebadautų)
    const fcW = cropBalance();
    const cropOnly = !GM_getValue('buildOn', true) && fcW !== null && fcW < WAR_CROP_MIN;
    if (!GM_getValue('buildOn', true) && !cropOnly && !myOrders().length) {
      vset('bIdleTs', Date.now());                                         // statybų nėra – sandėlio perteklius gali keliauti turgumi
      if (maybeChores()) return;
      setStatus('statybos išjungtos (karo režimas) – laukiu darbų');
      return scheduleNext(rand(3, 6));
    }
    planRound();
    try { const vd = jget('vdiary', []); vd.push([Date.now(), DID]); jset('vdiary', vd.slice(-500)); } catch (e) {}   // kur skriptas praleidžia laiką (diagnostika, eksportuojama su „Eiga“)
    // Jei sandėlis beveik pilnas ir eilėje yra vietos – pirma statyti, šalutiniai darbai palauks
    const capE = document.querySelectorAll('.capacity');
    const cW = num(capE[0]), cG = num(capE[1]);
    const stock = [1, 2, 3, 4].map(i => num(document.getElementById('l' + i)));
    const nearFull = cW && cG && stock.some((h, i) => h >= (i < 3 ? cW : cG) * STORAGE_LIMIT);
    // Statybos pirmiau už šalutinius darbus; kartais (25 %) žmogus pirma pasižiūri kitur – bet ne kai sandėlis pilnas
    // Kariniuose kaimuose (plėšimai, oazės, herojus, turgus) darbai ir statybos KAITALIOJASI: vienas ciklas – darbams, kitas – statyboms.
    // Anksčiau darbams tekdavo tik 25 % ciklų – kai resursų daug ir statyti visada yra ką, plėšimai, žvalgai ir oazės stovėdavo valandas (1c 14:11–17:53)
    if (!nearFull && !wakeActive()) {
      // reidų serija (liko karių namie) – darbai dažniau (du ciklai iš eilės), bet kas trečias ciklas VISADA statyboms – kitaip serija badintų statybas
      // STATYBOS PIRMIAU: jei darbai (žemėlapis, skenavimai, reidai…) buvo pradėti per pastaruosius CHORE_MAX_GAP_MIN min., šis ciklas – statyboms.
      // Anksčiau kariniame kaime kas antras ciklas buvo darbams, tad net kai laukas galėjo kilti ir resursų užteko, skriptas eidavo į žemėlapį (gyvai 11:05–11:09).
      // Darbai statybų neišbado: kai statyti nėra ką (eilė pilna / trūksta resursų), jie vykdomi žemiau (maybeChores prieš scheduleNext) be šio apribojimo.
      const run = vget('choreRun', 0) || 0;
      const turn = choreTurn();
      if (turn && maybeChores()) { vset('choreLast', true); vset('choreRun', run + 1); return; }
      vset('choreLast', false); vset('choreRun', 0);
    }

    const qLen = document.querySelectorAll('.buildingList ul li').length;
    if (qLen >= qCap()) {
      vset('bIdleTs', Date.now());                                         // eilė pilna – dabar statyti nėra ką
      const m = minTimer();
      if (maybeChores()) return;
      setStatus('eilė pilna, laukiama');
      return scheduleNext(isFinite(m) ? m + rand(1, 5) : rand(...RETRY), isFinite(m) && m <= sprintTimerMax());
    }

    // Taupymas įsikūrėjams: laukai keliami VISADA (tai nuolatinis augimas); stabdoma tik pastatų eilė ir karių treniravimas
    const saving = settlerSaving() && !nearFull;

    // CENTRAS (dorf2) – tik atidarant: išsaugota kopija naudojama, kol statybų eilė nepasikeitė (ir ne senesnė nei 30 min.);
    // pasikeitė (pastatas baigtas / pradėtas) – skriptas atidaro centrą, kaip žmogus, ir grįžta
    let builds;
    {
      const e = navGet('/dorf2.php', 30), qb = qBuildCount(), age = e ? Date.now() - e.ts : Infinity;
      const ok = e && e.builds && e.builds.length && e.uc === qb;   // eilė pasikeitė (pvz. ką tik pradėtas pastatas) – centras perskaitomas iš naujo (anksčiau 10 min. sena kopija rodė „laisva“ ir skriptas ~15 kartų ėjo į užimtą pastatą)
      if (!ok && Date.now() - (vget('d2Visit', 0) || 0) > 2 * 60000) { vset('d2Visit', Date.now()); vset('choreLast', true); setStatus('žiūriu centrą (dorf2)'); navGo('/dorf2.php'); return; }   // grįžus – statybų eilė (ne darbų)
      if (!e || !e.builds || !e.builds.length) { setStatus('centro (dorf2) perskaityti nepavyko – bandysiu vėliau'); return scheduleNext(rand(...RETRY)); }
      const st = [1, 2, 3, 4].map(i => num(document.getElementById('l' + i)));
      builds = e.builds.map(b => {                                          // „galima statyti dabar“ – pagal DABARTINIUS resursus (kopija gali būti kelių min.)
        const c = b.gid > 0 && !b.uc ? bCost(b.gid, b.lvl + 1) : null;
        return c ? { ...b, good: b.lvl < 20 && c.every((v, i) => st[i] >= v) } : { ...b };
      });
    }
    if (!builds.length) { setStatus('NEPAVYKO perskaityti pastatų (dorf2) – reikia pataisyti skriptą'); return; }
    try { recordProgress(builds, readFields(document)); } catch (e) {}
    { const lv = {}; for (const b of builds) if (b.gid) lv[b.gid] = Math.max(lv[b.gid] || 0, b.lvl); vset('blv', lv); }
    vset('bslots', builds.filter(b => b.gid).map(b => [b.slot, b.gid, b.lvl, b.uc ? 1 : 0]));   // v22.24: pastatų sąrašas (vieta, tipas, lygis, statoma) – perteklinių sandėlių griovimui

    const fields = readFields(document);
    { const sig = builds.map(b => b.slot + ':' + b.gid).join(','); if (sig !== vget('bldSig', '')) { vset('bldSig', sig); vset('cbNext', 0); } }   // pastatytas/nugriautas pastatas – „ką galima statyti“ perskaityti iš naujo
    vset('bldList', builds.map(b => ({ slot: b.slot, gid: b.gid, lvl: b.lvl, uc: b.uc }))); vset('fldList', fields.map(f => ({ slot: +f.slot, gid: f.gid, lvl: f.lvl, uc: f.uc })));   // užsakymų langui
    if (!fields.length) { setStatus('NEPAVYKO perskaityti laukų – reikia pataisyti skriptą'); return; }

    const have = [1, 2, 3, 4].map(i => num(document.getElementById('l' + i)));
    const capEls = document.querySelectorAll('.capacity');
    const caps = { w: num(capEls[0]), g: num(capEls[1]) };
    if (!caps.w || !caps.g) { setStatus('NEPAVYKO perskaityti sandėlio talpos – reikia pataisyti skriptą'); return; }

    const free = laneFree(fields, builds, qLen, qBuildCount());
    const blockedB = Date.now() < (vget('blockedUntil', 0) || 0);
    if (saving) free.building = false;

    const d = decide(fields, builds, have, caps, free, blockedB);
    vset('planDoneTs', d.planDone ? Date.now() : 0);                     // kaimas pastatytas – perteklius keliaus į HAMMER (drainChore)
    if (!GM_getValue('buildOn', true) && !cropOnly) { d.building = null; d.field = null; }   // karo režimas: tik užsakymai
    { const oa = orderAction(fields, builds, free, have); if (oa.demolish) return; if (oa.field) d.field = oa.field; if (oa.building) d.building = oa.building; if (oa.field || oa.building) d.ordered = true;
      if (oa.fieldWait && !oa.field) { d.field = null; d.resWait = `UŽSAKYMAS laukia resursų: ${oa.fieldWait}`; }            // užsakymas – pirmenybė: kol jo neįperkam, plano laukų nekeliam
      if (oa.buildingWait && !oa.building) { d.building = null; d.resWait = `UŽSAKYMAS laukia resursų: ${oa.buildingWait}`; } }
    if (Date.now() < (vget('fBlockedUntil', 0) || 0)) d.field = null;       // v23.07: laukų linija – „mygtuko nėra“ → pauzė (kaip pastatų linijai)
    { const tres = trainReserve();                                          // rezervas kariams – statybos jo neliečia
      if (tres.some(v => v >= 1)) for (const lane of ['field', 'building']) {
        const a = d[lane]; if (!a) continue;
        if (lane === 'field' && a.gid === 4) continue;      // grūdų laukai rezervo neliečiami: be grūdų nėra ir kariams (gyvai: grūdai 47 < rezervas 198 – grūdų laukas niekada nebūtų pakeltas)
        const cur = lane === 'field' ? fields.find(f => +f.slot === +a.slot) : builds.find(b => +b.slot === +a.slot);
        const cost = bCost(a.gid, a.kind === 'new' || !cur ? 1 : cur.lvl + (cur.uc ? 1 : 0) + 1);
        if (cost && cost.some((c, i) => have[i] - tres[i] < c)) { d[lane] = null; d.resWait = `${a.desc} – laukia, rezervas kariams ${tres.join('/')}`; }
      } }
    try {                                                                  // v22.06: STATYBŲ RĖMIMUI – ko šiam kaimui trūksta kitam pastatui ir (v22.07) laukui (tik laisvai linijai, kurios darbo neįperkam)
      const bn = jget('bNeed', {}) || {}; delete bn[DID];
      const fits = c => c && c.every((v, i) => v <= (i < 3 ? caps.w : caps.g));
      const lack = c => c && c.some((v, i) => have[i] < v);
      const items = [];
      const a = d.building;
      if (free.building && a && a.gid && !d.ordered) {
        const cur = builds.find(b => +b.slot === +a.slot);
        const cost = bCost(a.gid, a.kind === 'new' || !cur ? 1 : cur.lvl + (cur.uc ? 1 : 0) + 1);
        if (lack(cost) && fits(cost)) items.push({ cost, desc: a.desc });
      }
      // v22.07: ir LAUKAI – laukų linija laisva, bet plano lauko neįperkam: kurį lauką keltume turėdami resursų (tas pats sprendimas, tik visi laukai „įperkami“)
      if (free.field && !d.field && !d.ordered && GM_getValue('buildOn', true)) {
        const d2 = decide(fields.map(f => ({ ...f, good: true })), builds, have, caps, { field: true, building: false }, true);
        const f2 = d2 && d2.field, cur = f2 && fields.find(f => +f.slot === +f2.slot);
        const cost = cur ? bCost(cur.gid, cur.lvl + (cur.uc ? 1 : 0) + 1) : null;
        if (lack(cost) && fits(cost)) items.push({ cost, desc: f2.desc });
      }
      {                                                                    // v22.12: ar šis kaimas BAIGTAS – ir laukai, ir pastatai (pagal planą neliko ką statyti, net turint resursų) – tada statybų rėmime jis atiduoda iki 0 %
        const d3 = decide(fields.map(f => ({ ...f, good: true })), builds.map(b => ({ ...b, good: true })), have, caps, { field: true, building: true }, false);
        const fdn = !(d3 && d3.field), bdn = !!(d3 && (!d3.building || d3.complete));
        const fd = jget('fieldsDone', {}) || {}; fd[DID] = { done: fdn && bdn, fields: fdn, builds: bdn, ts: Date.now() }; jset('fieldsDone', fd);
      }
      if (items.length) {
        const cost = [0, 1, 2, 3].map(k => items.reduce((s2, it) => s2 + it.cost[k], 0));   // abiem linijoms kartu
        const me = ownVillageList().find(v => v.did === String(DID)) || {};
        if (me.x != null) bn[DID] = { need: cost.map((c, i) => Math.max(0, Math.min(c, i < 3 ? caps.w : caps.g) - have[i])), cost, desc: items.map(it => it.desc).join(' + '), x: me.x, y: me.y, ts: Date.now() };
      }
      jset('bNeed', bn);
    } catch (e) {}
    try { vset('bDiag', { ts: Date.now(), q: qLen, have, cw: caps.w, cg: caps.g, f: d.field ? d.field.desc : null, b: d.building ? d.building.desc : null, wait: d.resWait || d.desc || null, done: !!d.planDone, complete: !!d.complete, frF: !!free.field, frB: !!free.building }); } catch (e) {}   // v21.73: kaimų būsenos lentelei
    // DIAGNOSTIKA: laukų linija laisva, bet laukas nekeliamas – į žurnalą įrašom PRIEŽASTĮ (kad nereikėtų spėlioti)
    if (free.field && !d.field) {
      try {
        const why = [], sk = fields.filter(f => isSkipped('f' + f.slot)).map(f => '#' + f.slot);
        if (!GM_getValue('buildOn', true)) why.push('statybos išjungtos (karo režimas)');
        if (settleFocus() || eiRush()) why.push('antro kaimo fokusas / EI kepimas – laukai sustabdyti');
        if (sk.length) why.push('laukai, kuriuos praleidau po nepavykusių bandymų (6 val.): ' + sk.join(','));
        if (d.resWait) why.push(d.resWait);
        if (qLen >= qCap()) why.push('eilė pilna');
        const lo = fields.filter(f => f.gid !== 4 && !f.uc).map(f => f.lvl), mn = lo.length ? Math.min(...lo) : 0;
        const sig = why.join(' ; ') || `plano laukų žingsniai įvykdyti arba nepakanka resursų (žemiausias laukas ${mn}, resursai ${have.join('/')})`;
        if (vget('fieldIdleSig', '') !== sig || Date.now() - (vget('fieldIdleTs', 0) || 0) > 30 * 60000) { vset('fieldIdleSig', sig); vset('fieldIdleTs', Date.now()); log('Laukų linija laisva, bet laukas nekeliamas:', sig); actLog('laukų linija laisva, bet laukas nekeliamas: ' + sig, 'w'); }
      } catch (e) {}
    }
    if (cropOnly && !d.ordered) {                                          // karo režimas + mažai grūdų: tik žemiausias grūdų laukas
      d.building = null;
      if (!(d.field && d.field.gid === 4)) {
        const cf = fields.filter(f => f.gid === 4 && !f.uc && !isSkipped('f' + f.slot) && !(ROLE === 'HAMMER' && !hmOver10() && effLvl(f) >= 10)).sort((a, b) => a.lvl - b.lvl)[0];
        d.field = cf && free.field ? { lane: 'field', kind: 'upgrade', slot: cf.slot, gid: 4, key: 'f' + cf.slot, desc: `grūdų laukas #${cf.slot} → ${cf.lvl + 1} (karo režimas, laisvi grūdai ${fcW})` } : null;
      }
      if (!d.field) { if (maybeChores()) return; setStatus(`karo režimas: grūdų mažai (${fcW}/val.), bet grūdų lauko kelti dabar negalima`); return scheduleNext(rand(3, 6)); }
    }
    // 60 % taisyklė: sandėlis ≥60 % – pirma pastatas mieste, mažiau – pirma laukas (15 % atvejų atvirkščiai – žmogiška įvairovė)
    const whFill = Math.max(have[0], have[1], have[2]) / (caps.w || 1);
    const bFirst = (whFill >= LANE_SPLIT) !== (Math.random() < 0.15);
    const a = (d.building && d.field) ? (bFirst ? d.building : d.field) : (d.building || d.field);
    if (!a) {
      vset('bIdleTs', Date.now());                                         // šiuo metu nieko nestato
      if (!d.complete) GM_setValue('starvedTs', Date.now());   // nėra ką statyti (trūksta resursų) – herojus dirba resursams
      if (maybeChores()) return;
      if (wakeActive() && wakeFinish()) return;                         // nakties serija: viskas padaryta → miegoti
      if (d.complete) setStatus('planas įvykdytas');
      else setStatus((saving ? `taupau įsikūrėjams (${stGet().have || 0}/3), laukai – toliau; ` : '') + (d.resWait ? d.resWait : d.desc ? 'kitas: ' + d.desc : 'nėra ką daryti dabar'));
      const m = minTimer();
      const sprint = !d.complete && !d.resWait && qLen > 0 && isFinite(m) && m <= sprintTimerMax();   // trumpa statyba eina, planas dar nebaigtas – laukiam čia
      return scheduleNext(d.complete ? 1800 : (qLen && isFinite(m) ? (sprint ? m + rand(1, 4) : Math.min(m + rand(1, 5), rand(...RETRY))) : rand(...RETRY)), sprint);
    }

    setStatus('kitas: ' + a.desc);
    GM_setValue('pending', JSON.stringify({ ...a, did: DID, ts: Date.now() }));
    // v23.36: 2026-12 žaidimas nebeatidaro „build.php?id=<vieta>“ esamam pastatui (nukreipia į kaimo centrą) – naujas adresas /building?id=<tipas>&inslot=<vieta>
    const url = a.kind === 'new' || !a.gid ? `/build.php?id=${a.slot}` + (a.kind === 'new' ? `&category=${a.cat}` : '') : `/building?id=${a.gid}&inslot=${a.slot}`;
    later(humanDelay(), () => {          // laiką žymime išeinant, ne planuojant (kitaip ilga „žmogiška“ pauzė pasendina užduotį)
      try { const q = JSON.parse(GM_getValue('pending', 'null')); if (q) { q.ts = Date.now(); GM_setValue('pending', JSON.stringify(q)); } } catch (e) {}
      GM_setValue('navTs', Date.now());
      navTo(url);
    });
  }

  async function onBuild() {
    let p;
    try { p = JSON.parse(GM_getValue('pending', 'null')); } catch (e) { p = null; }
    if (!p || Date.now() - p.ts > 120000 || p.did !== DID) return;
    const sp0 = new URL(location.href).searchParams;
    if (location.pathname === '/building' && !sp0.get('inslot')) return;   // tai pastato TIPO puslapis (id = gid), ne vieta
    const id = sp0.get('inslot') || sp0.get('id');                         // v23.36: /building?id=<tipas>&inslot=<vieta>
    if (String(p.slot) !== id) return;
    GM_setValue('pending', 'null');

    await sleep(humanDelay() * 1000);
    let btn = null, anyBtn = null;
    if (p.kind === 'new') {
      const find = () => document.querySelector('#contract_building' + p.gid);
      let w = find();
      if (!w) {                                                      // pastatas gali būti kitame kategorijos skirtuke
        for (const tab of document.querySelectorAll('.contentNavi a.tabItem, a.tabItem')) {
          if (tab.classList.contains('active')) continue;
          hClick(tab); await sleep(1500);
          w = find(); if (w) break;
        }
      }
      btn = w && (w.querySelector('button.green.new') || w.querySelector('button.green'));
      anyBtn = w && w.querySelector('button');
    } else {
      btn = document.querySelector('.upgradeButtonsContainer button.green.build, button.green.build');
      anyBtn = document.querySelector('.upgradeButtonsContainer button, button.build');
    }
    // Ilgesnėms statyboms – „Construct 25% faster“ (reklama ~30 s, statyba prasideda pati)
    let usedVideo = false;
    if (btn && VIDEO_BOOST && GM_getValue('videoBoost', true) && Date.now() >= (GM_getValue('videoOffUntil', 0) || 0)) {
      const scope = (p.kind === 'new' ? document.querySelector('#contract_building' + p.gid) : document.querySelector('.upgradeButtonsContainer')) || document;
      const vbtn = scope.querySelector('button.videoFeatureButton');
      const ds = (scope.querySelector('.section1 .value') || {}).textContent || '';
      const m = ds.trim().match(/^(\d+):(\d\d):(\d\d)$/);
      const sec = m ? (+m[1]) * 3600 + (+m[2]) * 60 + (+m[3]) : 0;
      if (vbtn && !vbtn.disabled && !/disabled/.test(vbtn.className) && sec > VIDEO_MIN_SEC) {
        GM_setValue('builtTs', Date.now()); vset('builtAt', Date.now()); actLog('PRADĖTA statyba (su reklama): ' + p.desc, 'b');
        hClick(vbtn);
        usedVideo = true;
        log('Paspausta su reklama:', p.desc, ds.trim());
        clearFail(p.key);
        await sleep(rand(...VIDEO_WAIT) * 1000);
        const vd = document.querySelector('.videoFeatureVideoDialog');
        if (vd && vd.offsetParent) {      // reklama neužsidarė – nebandom 2 val.
          GM_setValue('videoOffUntil', Date.now() + 2 * 3600 * 1000);
          setStatus('reklamos langas neužsidarė – pagreitinimas išjungtas 2 val.');
          log('Reklamos langas neužsidarė');
        }
      }
    }
    if (usedVideo) { /* jau paspausta */ }
    else if (btn) { GM_setValue('builtTs', Date.now()); vset('builtAt', Date.now()); actLog('PRADĖTA statyba: ' + p.desc, 'b'); warmMark(); hClick(btn); log('Paspausta:', p.desc); clearFail(p.key); }
    else {
      log('Mygtuko nėra:', p.desc); actLog('mygtuko nėra (statyba nepradėta): ' + p.desc, 'w');
      if (!anyBtn) registerFail(p.key);          // jokio mygtuko = trūksta reikalavimų / pasikeitusi struktūra
      const busy = !btn && /Travian Plius|Travian Plus|leidžia užsakyti į eilę|more construction/i.test(clean((document.querySelector('.upgradeButtonsContainer') || document.body).innerText || ''));
      if (busy) { log('Statybų eilė užimta (puslapis siūlo Plus) – ta linija laukia, kol baigsis dabartinė statyba'); actLog('statybų eilė užimta – laukiu, kol baigsis dabartinė', 'w'); }
      if (p.lane === 'building') vset('blockedUntil', Date.now() + (busy ? rand(150, 240) : rand(...RETRY)) * 1000);
      else vset('fBlockedUntil', Date.now() + (busy ? rand(150, 240) : rand(...RETRY)) * 1000);   // v23.07: ir laukams – kitaip amžinas ciklas
      vset('bIdleTs', Date.now());                                         // šiame apsilankyme statyti nepavyko – galima eiti į kitą kaimą
    }
    later(rand(3, 8), () => (navTo('/dorf1.php')));
  }

  // ---- Kaimo kėlimo eigos žurnalas: kas ir kada pakilo (nuo pirmo matymo valandomis) – vėliau naudojamas planui tobulinti ----
  function recordProgress(builds, fields) {
    const snap = vget('snap', null), now = Date.now();
    const cur = { b: {}, f: {} };
    for (const b of builds) if (b.gid) cur.b[b.gid] = Math.max(cur.b[b.gid] || 0, b.lvl);
    for (const f of fields) cur.f[f.slot] = f.lvl;
    const logA = jget('progLog', []);
    let t0 = GM_getValue('progStart', 0); if (!t0) { t0 = now; GM_setValue('progStart', now); }
    const h = +((now - t0) / 3600000).toFixed(2);
    if (snap) {
      for (const g in cur.b) if ((cur.b[g] || 0) > (snap.b[g] || 0)) logA.push({ h, v: DID, b: +g, l: cur.b[g] });
      for (const sl in cur.f) if ((cur.f[sl] || 0) > (snap.f[sl] || 0)) logA.push({ h, v: DID, f: +sl, gid: (fields.find(x => x.slot === +sl) || {}).gid, l: cur.f[sl] });
    }
    vset('snap', cur);
    jset('progLog', logA.slice(-3000));
  }
  function exportProgress() {
    const data = { world: location.hostname, exported: new Date().toISOString(), start: GM_getValue('progStart', 0), log: jget('progLog', []), prev: jget('progLogPrev', null), visits: jget('vdiary', []) };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
    a.download = 'travian-eiga-' + location.hostname.split('.')[0] + '.json';
    document.body.appendChild(a); a.click(); a.remove();
  }

  // Naujas serveris / nauja paskyra: išvalyti visus ankstesnio pasaulio duomenis (paliekami tik jungikliai ir ankstesnė eiga)
  if (!/^lobby\./.test(location.hostname) && GM_getValue('world', '') !== location.hostname) {
    try { const old = GM_getValue('progLog', ''); if (old && old !== '[]') GM_setValue('progLogPrev', JSON.stringify({ world: GM_getValue('world', ''), start: GM_getValue('progStart', 0), log: JSON.parse(old) })); } catch (e) {}
    const keep = ['enabled', 'videoBoost', 'heroAutoRes', 'heroPtsMode', 'oasisMode', 'trainOn', 'cagesOn', 'progLogPrev'];
    try { for (const k of GM_listValues()) if (!keep.includes(k)) GM_deleteValue(k); } catch (e) {}
    GM_setValue('world', location.hostname);
    GM_setValue('worldName', location.hostname.split('.')[0]);
    log('Naujas pasaulis – ankstesni duomenys išvalyti:', location.hostname);
  }
  // Lobby kortelėje rašomas pasaulio pavadinimas (pvz. „International 30“), ne „ts30“ – įsimenam skirtuko pavadinimą
  if (!/^lobby\./.test(location.hostname) && /\S/.test(document.title) && !/travian/i.test(document.title)) GM_setValue('worldTitle', document.title.trim());

  // Lobby: po atsijungimo grįžti į žaidimą („Žaisti dabar“)
  if (/^lobby\./.test(location.hostname)) {
    if (!enabled() || !AUTO_RELOGIN) return;
    if (document.querySelector('input[type=password]')) { log('Lobby prašo prisijungti – to nedarau'); return; }
    const brk = (GM_getValue('breakEnd', 0) || 0) - Date.now();
    const wv = (() => { try { return wavesActive(); } catch (e) { return false; } })();
    const wait = wv ? rand(25, 150) : inPause() ? pauseWakeSec() : Math.max(rand(25, 150), onBreakNow() ? brk / 1000 + rand(20, 240) : 0);          // naktį – tik ryte, per pertrauką – po jos, kaip žmogus; v22.01: aktyvus bangų planas / kampanija – grįžtam iškart, net naktį
    if (wv) actLog('Lobby: išmesta iš žaidimo, o bangų planas / kampanija aktyvi – grįžtu į žaidimą po ' + Math.round(wait) + ' s');
    later(wait, () => {
      if (Date.now() - (GM_getValue('reloginTs', 0) || 0) < 10 * 60000) { log('Ką tik bandyta grįžti – laukiu'); return later(rand(600, 900), () => location.reload()); }
      const btns = [...document.querySelectorAll('button.playNow, button, a')].filter(b => b.offsetParent && /žaisti dabar|play now|jetzt spielen/i.test(b.textContent));
      // Kortelė = artimiausias tėvas, kuriame yra tik vienas „Žaisti dabar“; jos tekste turi būti pasaulio pavadinimas (tikslus žodis, kad „30“ nesutaptų su „3“)
      const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const names = [GAME_WORLD, GM_getValue('worldTitle', ''), GM_getValue('worldName', '')].filter(Boolean);
      const card = b => { let c = b.parentElement; for (let i = 0; i < 10 && c; i++) {
        const n = [...c.querySelectorAll('button, a')].filter(x => btns.includes(x) && !btns.some(y => y !== x && x.contains(y))).length;   // <a><button> skaičiuojam kaip vieną
        if (n > 1) return false;
        // lobby kortelės tekste vardas ir pasaulis sulipę be tarpo („llauriisInternational 50<1h“), todėl prieš pavadinimą ribos nereikalaujam; po jo – tik ne skaitmuo („30“ ≠ „3“)
        if (names.some(nm => new RegExp(esc(nm) + '(?!\\d)', 'i').test(c.textContent))) return true;
        c = c.parentElement; } return false; };
      const btn = btns.find(card) || (btns.length === 1 ? btns[0] : null);
      if (!btn && btns.length > 1) { log('Lobby: keli pasauliai, savo neatpažinau. Ieškota:', names.join(' / ')); actLog('Lobby: keli pasauliai, savo neatpažinau (' + names.join(' / ') + ')'); }
      if (!btn) { log('Lobby: „Žaisti dabar“ nerastas'); actLog('Lobby: „Žaisti dabar“ nerastas'); return; }
      GM_setValue('reloginTs', Date.now());
      if (!onBreakNow() && Date.now() >= (GM_getValue('sessEnd', 0) || 0)) GM_setValue('sessEnd', 0);   // pertrauka / dar neišsekusi sesija neprarandama
      log('Lobby: grįžtu į žaidimą'); actLog('Lobby: grįžtu į žaidimą');
      hClick(btn);
    });
    return;
  }

  addUI();
  try { remoteInit(); } catch (e) {}                                   // v23.18: telefono pultas (veikia ir sustabdžius – kad galėtum paleisti iš telefono)
  setInterval(waveTick, 1000);                                           // v21.91: sinchroninės bangos – veikia ir kai skriptas sustabdytas (STOP)
  actLog('puslapis ' + PATHN(location.pathname) + (enabled() ? '' : ' (skriptas SUSTABDYTAS – STOP)'));
  // Naujoko apsauga – pabaiga nuskaitoma automatiškai iš užrašo „Dar turite 21:19:48 val. naujoko apsaugos“ (nieko įrašinėti nereikia)
  try {
    const pm = clean(document.body.innerText).match(/(?:(\d+)\s*d\.?\s*)?(\d+):(\d\d):(\d\d)[^\n]{0,25}?(?:naujoko apsaug|beginner.?s protection)/i);
    if (pm) {
      const end = Date.now() + ((+(pm[1] || 0) * 24 + +pm[2]) * 3600 + +pm[3] * 60 + +pm[4]) * 1000;
      GM_setValue('protEnd', end - 10 * 60000);                         // 10 min. atsarga
      GM_setValue('protSeen', Date.now());
    }
  } catch (e) {}
  noteBorn();
  try { if (/build/.test(location.pathname)) setTimeout(noteDemolish, 1500); } catch (e) {}
  try { const si = stockInfo(); if (si.cw > 0 && si.cg > 0) vset('stockNow', { h: si.have, cw: si.cw, cg: si.cg, ts: Date.now() }); } catch (e) {}   // v22.43: kiekvieno kaimo atsargos (herojaus gamybai)
  if (!enabled()) { setStatus('išjungta'); return; }
  const path = PATHN(location.pathname);
  // Sargas: jei skriptas atvedė į kitą puslapį, o po kelių minučių vis dar čia – grįžti į dorf1 (kad niekada neužstrigtų)
  if (!path.includes('dorf1') && Date.now() - (GM_getValue('navTs', 0) || 0) < 90000) {
    const here = location.href;
    later(rand(360, 600), () => { if (location.href === here && enabled() && !inPause()) { log('Sargas: užstrigta, grįžtu į dorf1'); navTo('/dorf1.php'); } });
  } else if (!path.includes('dorf1')) {
    // Puslapį atidarė žmogus (ne skriptas): jei 3+ min. niekas nejuda ir darbo nėra – grįžtu į dorf1, kad botas nestovėtų
    let act = Date.now();
    ['mousemove', 'keydown', 'click', 'scroll', 'touchstart'].forEach(ev => document.addEventListener(ev, () => { act = Date.now(); }, { passive: true }));
    const back = () => {
      if (!enabled()) return;
      const choreLive = !!GM_getValue('chore', '') && Date.now() - (GM_getValue('choreTs', 0) || 0) < 120000;   // pasenęs (nebaigtas) darbas negali laikyti puslapio amžinai
      if (Date.now() - act < 180000 || choreLive) return later(rand(45, 90), back);
      log('Sargas: stoviu ne dorf1 be darbo – grįžtu'); navTo('/dorf1.php');
    };
    later(rand(200, 300), back);
  }
  // v21.63: UŽSTRIGIMO SARGAS, KURIO NEPERKRAUNA PUSLAPIO PERKROVIMAS. Žaidimas pats perkrauna Kareivinių/Arklidės puslapį (?reload=auto) kaskart, kai baigiamas treniruoti vienetas (kas ~70 s, kai eilė ilga) –
  // visi aukščiau esantys sargo laikmačiai (200–600 s) po kiekvieno perkrovimo prasidėdavo iš naujo ir niekada nesuveikdavo: 15.11 skriptas 7 val. sėdėjo Kareivinėse ir nelankė kitų kaimų.
  // Todėl „kiek laiko jau ne dorf1 be darbo“ laikom GM saugykloje (išlieka per perkrovimus), o žmogaus veiklą (tikrus pelės / klaviatūros įvykius) – irgi.
  if (path.includes('dorf1')) { GM_setValue('offSince', 0); }
  else if (!/^lobby\./.test(location.hostname)) {
    let actW = 0;
    ['mousemove', 'keydown', 'click', 'scroll', 'touchstart'].forEach(ev => document.addEventListener(ev, e => { if (e.isTrusted && Date.now() - actW > 5000) { actW = Date.now(); GM_setValue('lastAct', actW); } }, { passive: true, capture: true }));
    const stuckChk = () => {
      try {
        if (!enabled() || inPause() || onBreakNow()) return;
        const t = Date.now(), choreLive = !!GM_getValue('chore', '') && t - (GM_getValue('choreTs', 0) || 0) < 120000;
        let off = GM_getValue('offSince', 0) || 0;
        if (!off || choreLive || t - (GM_getValue('offSeen', 0) || 0) > 5 * 60000) off = t;       // nepertraukiamas buvimas ne dorf1 be darbo
        GM_setValue('offSince', off); GM_setValue('offSeen', t);
        if (!choreLive && t - off > STUCK_OFF_MS && t - (GM_getValue('lastAct', 0) || 0) > 3 * 60000) {
          GM_setValue('offSince', 0); log('Sargas: >' + Math.round(STUCK_OFF_MS / 60000) + ' min. ne dorf1 be darbo (puslapis nuolat persikrauna) – grįžtu'); actLog('užstrigo ne dorf1 (' + path + ') – grįžtu į dorf1');
          navTo('/dorf1.php');
        }
      } catch (e) {}
    };
    stuckChk(); setInterval(stuckChk, 30000);
  }
  // Atidarytame puslapyje kartais paslenkam ir „pavartom“ pelę (nebalansuojantys įvykiai neskaičiuojami kaip žmogaus veikla sargui)
  if (!/^lobby\./.test(location.hostname)) {
    const wander = () => {
      try {
        if (inPause() || onBreakNow()) return setTimeout(wander, rand(60000, 120000));       // naktį ir per pertrauką – jokių judesių (žmogus, išėjęs nuo kompiuterio, pele nejudina)
        const x = rand(40, innerWidth - 40), y = rand(60, innerHeight - 40);
        document.body.dispatchEvent(new MouseEvent('mousemove', { bubbles: false, clientX: x, clientY: y, screenX: x, screenY: y }));
        if (Math.random() < 0.25) window.scrollBy({ top: rand(-300, 450), behavior: 'smooth' });
      } catch (e) {}
      setTimeout(wander, rand(7000, 26000));
    };
    setTimeout(wander, rand(3000, 9000));
  }
  // Ne dorf1 puslapiuose: kaimų sąrašo ženklas (žr. indicatorScan) – jei kur nors artėja kariai, grįžtam į dorf1 ir ten atpažįstam laiką (ne kai vyksta darbas)
  if (!path.includes('dorf1') && !/^lobby\./.test(location.hostname)) {
    const indChk = () => {
      try {
        if (!enabled()) return;
        if (!!GM_getValue('chore', '') && Date.now() - (GM_getValue('choreTs', 0) || 0) < 120000) return;
        if (indicatorScan()) later(rand(4, 12), () => navTo('/dorf1.php'));
      } catch (e) {}
    };
    setTimeout(indChk, rand(3000, 7000)); setInterval(indChk, rand(70000, 110000));
  }
  navCapture();                                                           // atidarytą puslapį išsaugoti, jei jo reikia (vietoj skaitymo fone)
  if (hopArrive()) { /* tarpinis puslapis – netrukus einam į tikslą */ }
  else if (chorePending('visit')) onVisit();
  else if (path.includes('dorf1')) onDorf1();
  else if (path.includes('/tasks')) onTasks();
  else if (path.includes('/hero')) onHero();
  else if (path.includes('build') && chorePending('cp')) onCp();
  else if (path.includes('build') && chorePending('celebrate')) onCelebrate();
  else if (path.includes('build') && (chorePending('raidSend') || chorePending('raidConfirm') || chorePending('raidDone'))) onRaidSend();
  else if (path.includes('build') && chorePending('research')) onResearch();
  else if (path.includes('build') && chorePending('smith')) onSmith();
  else if (path.includes('build') && chorePending('npc')) onNpc();
  else if (path.includes('build') && chorePending('offer')) onOffer();
  else if (path.includes('build') && chorePending('supply')) onSupply();
  else if (path.includes('build') && chorePending('demolish')) { noteDemolish(); onDemolish(); }
  else if (path.includes('build') && chorePending('expSlots')) onExpSlots();
  else if (path.includes('karte') && chorePending('expScan')) onExpScan();
  else if (path.includes('karte') && chorePending('expFound')) onExpFound();
  else if (path.includes('build') && (chorePending('expSend') || chorePending('expConfirm'))) onExpSend();
  else if (path.includes('build') && !GM_getValue('chore', '') && Date.now() - (GM_getValue('smithClickTs', 0) || 0) < 60000) {   // v22.57: ką tik paspaustas kalvės „Tobulinti“ – puslapis persikrovė, nestovim (anksčiau – ~8–20 min.)
    GM_setValue('smithClickTs', 0); setStatus('kalvės tobulinimas pradėtas – grįžtu į kaimą'); later(rand(4, 10), () => navTo('/dorf1.php'));
  }
  else if (path.includes('build') && !GM_getValue('chore', '') && Date.now() - (GM_getValue('demoClickTs', 0) || 0) < 60000) {   // v22.57: be „griovimo formos“ sąlygos – griaunant jos puslapyje nebelieka (02.12 H stovėjo 20 min.)   // v22.47: ką tik paspaustas „Nugriauti“ (puslapis persikrovė) – nestovim, grįžtam dirbti
    GM_setValue('demoClickTs', 0); setTimeout(noteDemolish, 800); setStatus('griovimas pradėtas – grįžtu į kaimą');
    later(rand(4, 10), () => navTo('/dorf1.php'));
  }
  else if (path.includes('build') && chorePending('vlRun')) onVlRun();
  else if (path.includes('build') && chorePending('vlStart')) onVlStart();
  else if (path.includes('build') && chorePending('vlFastRun')) onVlFastRun();
  else if (path.includes('build') && chorePending('vlFastStart')) onVlFastStart();
  else if (path.includes('build') && chorePending('flRun')) onFlRun();
  else if (path.includes('build') && chorePending('flStart')) onFlStart();
  else if (path.includes('build') && chorePending('cropBuy')) onCropBuy();
  else if (path.includes('build') && chorePending('trade')) onTrade();
  else if (path.includes('build') && (chorePending('recall') || chorePending('recallConfirm'))) onRecall();
  else if (path.includes('build') && (chorePending('train') || chorePending('trainDone'))) onTrain();
  else if (path.includes('build') && (chorePending('oasisSend') || chorePending('oasisConfirm') || chorePending('oasisDone'))) onRally();
  else if (path.includes('build')) onBuild();
  else if (path.includes('karte') && chorePending('farmScan')) onFarmScan();
  else if (path.includes('karte') && chorePending('siteScan')) onSiteScan();
  else if (path.includes('karte') && chorePending('eoScan')) onEoScan();
  else if (path.includes('karte') && chorePending('popIntel')) onPopIntel();
  else if (path.includes('karte') && chorePending('mapCheck')) onMapCheck();
  else if (path.includes('karte')) onMap();
  else if (/dorf2|statistics|report|alliance/.test(path)) onWander();
})(NS.get, NS.set, NS.del, NS.list);
})();
