# Permis B: prototype web (HTML/CSS/JS)

Prototype dyal app l-code de la route (permis B) bach n-testiw l-UX qbel ma ndiroha b Flutter.

## Tlanci l-app

```powershell
powershell -ExecutionPolicy Bypass -File app\tools\serve.ps1
```
Moraha 7ell `http://localhost:8080/` f Firefox (ola ay navigateur). Ila 7elliti `index.html` direct (double-clic) tahiya khdama.

## Structure

```
app/
  index.html          page wa7da (SPA)
  css/styles.css      design b7al iOS (listes "inset grouped", police système), couleurs: khdar ghamee9 (#0e6b4a) + dhahbi (#e2a62b),
                      background b des vagues khfaf kayt7errkou b chwiya (.backdrop f index.html)
  sw.js               cache offline: tsawer, plaques w sout kayb9aw f t-téléphone (cache-first), l-app network-first
  manifest.webmanifest  bach tkhdem b7al app (PWA)
  js/app.js           Store (localStorage) + logique quiz + écrans
  data/series.json    SOURCE dyal les questions (hada li ghadi ykhdem bih Flutter)
  data/series.js      généré mn series.json (bach l-app tkhdem b file://)
  data/signs.js       les plaques (52 علامة) mrsoumin b SVG + groupes (خطر، منع، إجبار...)
  data/lessons.js     les cours (9 دروس) b blocks: p / h / list / tip / warn / signs
  data/rules.js       القواعد الذهبية: 9 decks (58 carte), kol carte: qa3ida 9sira + حيلة + plaques ola ra9m kbir
  js/drive.js         السوق: mini-jeux dyal l-examen pratique (الكرينو، البلاصة باللور، الطلعة), canvas
  js/drive/           السوق 3D (three.js mn CDN, kayt7mmel ghir mnin kat7ell): engine / maneuvers / city / index
  js/i18n.js          3 loghat: _t('… {0} …', x) + tarjama dyal les fichiers data (الدارجة hiya l-asl)
  data/i18n/          ar.js w zgh.js, mولّدين b tools/i18n/build.py (ma t3eddelhomch b l-yed)
  data/infractions.js المخالفات والعقوبات (page infographic)
  data/lights.js      الأضواء: 8 anwa3 + 14 7ala (cours, simulateur, tableau)
  data/signs-guide.js chno khassek dir + rasm l kol 3alama (popup)
  assets/videos/      tsawer dyal les questions (dossier l kol vidéo: q01.jpg, q02.jpg...)
  assets/audio/       sout dyal les questions (<id>.mp3), mn tools/tts (ila kayn)
  tools/build-data.ps1  y3awed ygénéré series.js + "video N/questions video N.txt"
  tools/serve.ps1       serveur local sghir (bla Node/Python)
```

Ila bddelti chi 7aja f `series.json`, run:
```powershell
powershell -ExecutionPolicy Bypass -File app\tools\build-data.ps1
```

## Format dyal so2al (series.json)

```json
{
  "id": 3, "time": "2:16", "timeSec": 136, "answerTimeSec": 167,
  "image": "assets/video1/q03.jpg",
  "question": "...",
  "answers": [{ "n": 1, "text": "..." }],
  "correct": [2, 4],
  "explanation": "..."
}
```
`correct` dima liste, 7it kayn so2alat fihom 2 ajwiba s7a7.

## Les écrans

- **Première ouverture**: écran d'accueil (3 points), mn ba3d smiya + couleur. L-profil kayban b l-7arf l-wel dyal smiya f dayra mlouna (b7al Contacts f iPhone), bla emoji.
- **Accueil**: grand titre "مرحبا، ..."، الجاهزية، السلسلة الجاية، w listes: السلاسل · سلاسل العلامات · امتحان على قدك · الدروس · علامات المرور · امتحان العلامات السريع · أخطائي · التحليل.
- **الامتحانات**: grille dyal 36 série (khdra = najja7, 7amra = ma najja7ch, nokta zar9a = tdrrb fiha), w "حسب النوع".
- **سلاسل العلامات**: 9 séries dyal 40 so2al ghir mn l-catégorie `signs` (3alamat + wad3iyat b tsawer), `signSeries` f series.json.
- **Confirmation (intro)**: 9bel ma tbda série: 3adad l-as2ila, l-wa9t, ch7al khassek bach tnja7, a7sen natija, امتحان / تدريب, w قراءة السؤال بالصوت. Mn ba3d "ابدا".
- **Quiz**: so2al kayt9ra b sout (`speechSynthesis`, sout 3arbi dyal l-appareil, ar-MA ila kan). F l-imti7an l-wa9t (30 s) kaybda mnin ykmel l-9raya. Bouton dyal sout f l-bar. Ila ma kaynch sout 3arbi, l-bouton kaykhba w l-réglage kaybeyyen kifach tzido.
- **Natija**: score /40 (32 bach tnja7), "برافو" ila 40/40, sa7i7 / ghalat / sala l-wa9t, mlakhas (fin nta mzyan, chno khassek trraje3), natija 7asab kol naw3 f had série, lien l l-ta7lil dyal l-profil.
- **مراجعة**: l-as2ila l-ghalta ola ga3 l-as2ila, so2al f kol carte, swipe (RTL: jerr l-imin = li moraha) ola boutons / flèches.
- **التحليل (profil)**: الجاهزية + ch7al mn naw3 مزيان / متوسط / ضعيف / ما تيستيتيش, الخطوات الجاية, نقاط القوة, نقاط الضعف, باقي ما كافيش, w **مازال ما تيستيتي راسك فيهم** (naw3 ma jawebti fih 3la 7ta so2al ma kaytsemmach d3if).
- **الدروس**, **علامات المرور**, **امتحان العلامات السريع**, **أخطائي**, **الإعدادات** (المظهر, الصوت, خلط الأسئلة, الحركة).
- Back dyal navigateur/telephone khdam (history).
- L-ktaba: bla emoji, bla "—", bla gradients, ton 3adi (bla "!" w bla mbalgha).

### Kifach kat7seb الجاهزية
- Kol jawab kayt2ajjel (`items`: a5er 5 dyal l-mo7awalat l kol so2al/3alama). Mastery = moyenne dyal a5er 3.
- Kol catégorie (11 dyal les questions + 6 dyal les plaques) 3ndha niveau (`topicLevel()`): مازال ما تيستيتي راسك / عاد بديتي / ضعيف (<50%) / متوسط (<80%) / مزيان (≥80%) / ممتاز (≥90%).
  "مزيان" khassha ness dyal les questions dyal l-catégorie mjarrbin (`enoughRatio`, 3la l-a9al `enoughMin`), machi ghir jawab wa7ed.
- % = moyenne dyal les catégories (mastery × ch7al jarrbti mn l-catégorie).
- **واجد** ghir ila ga3 les catégories مزيان/ممتاز, w moyenne dyal a5er 5 examens b l-wa9t (ila kaynin) ≥ 80%.
- Statuts: ما بديتيش, عاد بديتي (< 30 so2al), بعيد (< 50%), كتقدم (< 70%), فالطريق, قريب, واجد.
- Kol so2al f `series.json` 3ndo `topic` (11 catégorie, chouf lte7t).

### Les animations
- `render('forward')`: l-page l-jdida katdkhol khfifa mn lissar (RTL, b7al iOS) w l-9dima katmchi l-limen. `render('back')`: l-3aks.
- Tswira (zoom): katkber mn blasstha b wa7ed "pop" khfif (cubic-bezier .34,1.4). Tsawer w les plaques kayban b pop sghir mnin kaybanou. `render('step')`: ghir l-contenu kayt7errek l-jnab (so2al, dars, 3alama).
- Bla `motion` f les réglages, kantb3o l-appareil (`prefers-reduced-motion` -> fade khfif). L-user y9der ybeddel mn الإعدادات > الحركة. (Ila Windows fih "Effets d'animation" m7biyin, l-app katdir ghir fade.)

Tlanci b Python 3la Mac: `python3 -m http.server 8080` men dossier `app/`.

### القواعد الذهبية
- Kol carte mtab9a m3a les cours w m3a les réponses dyal la banque (ma kayn walo mn rasna). Swipe b7al l-murāja3a.
- "قاعدة اليوم" f l-accueil, w bouton "القاعدة الذهبية" f l-feedback mnin katghlat (deck dyal nafs l-catégorie).

### السوق (mini-jeux)
- الكرينو w البلاصة باللور: voiture mn l-fou9 (modèle bicyclette), volant = slider, pedals قدام / لور (wla les flèches). Darba ola khrouj = khasra. Rbe7 = l-voiture west l-blassa, msta9ima w wa9fa. Les étoiles 3la 7sab 3adad l-7arakat.
- الطلعة: dbriyaj (slider), بنزين, فران اليد. Kat-tfa ila nzel l-moteur ta7t 520 tr/min, ola ila tle9ti d-dbriyaj b zerba; khasra ila rje3ti l-lor ktar mn 50 cm.
- Les niveaux t-testaw b simulation (nafs l-physique) bach nt2akdo belli kayt9ddo ytrb7o.
- Les étoiles f `permis.p.<id>.drive.mini`.

### Les catégories dyal l-permis
- Daba ghir B. Ghadi nzidou les autres (Maroc) mn ba3d: kol catégorie ghadi tkoun 3ndha `series.json` dyalha.

### Langues (الدارجة / العربية / ⵜⴰⵎⴰⵣⵉⵖⵜ)
- Kol nas f l-code w f `data/` mktoub b darija. F l-interface: `_t('… {0} …', x)`; `js/i18n.js` kay7mmel ghir l-qamous dyal l-logha l-mkhtara w kaytarjem les fichiers data. Tbdil l-logha (première page wla الإعدادات) kay3awed y7mmel l-page.
- Amazigh mktoub f `tools/i18n/out/` b l-7ourouf l-latinia dyal IRCAM w kayt7ewwel l Tifinagh; l-page katweli LTR. Khassha mouraja3a mn chi wa7ed kayhder biha.
- Zdti nas jdid? `node tools/i18n/extract-data.js` (data), `python3 tools/i18n/build.py extract` (interface), tarjem li naqes f `tools/i18n/out/`, mn ba3d `python3 tools/i18n/build.py` (khasso y3ti 0 missing). Les termes: `tools/i18n/GLOSSARY.md`.

### Les pages l-khrin
- **المخالفات والعقوبات**: hub b 8 cartes, kol qism f page bou7dha.
- **الأضواء**: 8 anwa3, page l kol ضو, simulateur dyal l-7alat, w tableau (الحالات × الأضواء).
- **علامات المرور**: page wa7da b chips l kol 3a2ila; tap 3la 3alama -> popup b rasm w "شنو خاصك دير".
- **السوق 3D**: 5 مناورات + مدينة (khassa l-internet l-merra l-wla bach t7mmel three.js). `?debug` kay3ti `window.__drv`. Les étoiles f `drive.best`, w dyal les mini-jeux f `drive.mini`.
- **الوقوف = arrêt (7bsa 9sira), التوقف = stationnement** (b7al les questions dyal l-banque).
- **Splash**: animation CSS mnin kat7ell l-app (merra wa7da f kol session, tap kaydouzha).

### Offline (tsawer f t-téléphone)
- `sw.js` kay7fed kol fichier dyal `assets/` l-merra l-wla li kayban. Mnin kat7ell série, tsawer dyalha kayt7mlou 9bel.
- الإعدادات > حمل التصاور: kay7mel ga3 tsawer + les plaques (1480 fichier) f merra wa7da.

### Sout dyal les questions (Gemini TTS, Google AI Studio)
```powershell
cd tools\tts; npm install
node gemini-tts.mjs --dry          # chouf chnou ghadi yt9ra
node gemini-tts.mjs --sample 3     # 3 as2ila bach tsme3 9bel
node gemini-tts.mjs                # ga3 li ma 3ndhomch sout (y9der ytwe9ef w y3awed)
```
- L-clé: dirha nta f `tools/tts/.env` (`GEMINI_API_KEY=...`, mn https://aistudio.google.com/apikey). `.env` ma kaytla3ch l git.
- Kaykteb `app/assets/audio/<id>.mp3` (mono 32 kbps, ~4 Ko/s) w kayzid `audio` f series.json/js. L-app kat9ra l-mp3 ila kayn, sinon sout dyal l-appareil.

## Les questions (1409 so2al mn 113 vidéo dyal la chaîne + 80 dyalna)

Les 80 dyalna (`o-…`, ماشي منقولين) f `tools/original/questions.json`, b chno khass ytsawer f `tools/original/PHOTOS.md`.
`node tools/original/add-to-bank.mjs` kayzidhom l series.json/js bla ma y3awed yبني kolchi. `build-series.mjs` kay7taj `out/storyboards` (machi f git).

Pipeline f `tools/youtube/` (Windows / Mac, khass Node + Chrome):

```bash
cd tools/youtube && npm install
node scrape.mjs list           # out/videos.json  (ga3 les vidéos)
node scrape.mjs transcripts    # out/transcripts/<id>.json + .txt
node scrape.mjs storyboards    # out/storyboards/<id>/  (tsawer sghar dyal l-aperçu, 320x180)
node slides.mjs                # out/slides/<id>/  (slide l kol so2al + planches)
# mn ba3d: curated/<id>.json, b les règles li f CURATE.md
node build-series.mjs --check  # kay7seb w kay3ti out/review.json, bla ma yktb walo
node build-series.mjs          # app/data/series.json + series.js + tsawer
```
- `curated/<youtubeId>.json`: les questions dyal kol vidéo. `doubt` = so2al khass chi wa7ed yt2akked mnno, `skip: true` = m7eyyed,
  `photoOnly: true` = nkhelliw ghir l-photo (l-ktaba dyal slide katbeyyen l-jawab).
- `build-series.mjs` kay7eyyed l-mkerrer (nafs l-photo + text 9rib + nafs l-jawab) w kaykhlli les id dyal les questions kima homa.
- **Les séries** b7al l-imti7an l-7a9i9i: 40 so2al (32 bach tnja7), kol série fiha ga3 les catégories b nafs n-nisba dyal la banque
  (~10 3alamat, 5 mokhalafat, 4-5 mécanique, 3-4 watha2i9...), mn 30+ vidéo, bla jouj as2ila kaychbhou l b3dhom, w l-mawdou3 ma kayt3awedch
  mor b3dou. Kol so2al kayn f série wa7da 3la l-a9al (36 série × 40 = 1440 blassa, 1409 so2al, 31 m3awdin). L-id dyal série fih hash dyal l-contenu (ila tbeddlat, l-best score l-9dim ma kayb9ach).
- **Beddel tswira**: 7ett tswira jdida f `app/assets/videos/<vidéo>/qNN.jpg` b nafs smiya. Le script ma kaymss7ch fichier li kayn.
- Tsawer l-7aliyin mo2a99atin: homa mn les vidéos dyal la chaîne (watermark) -> khasshom ytbeddlou ola l-idn dyal moul la chaîne 9bel publication.
- Ma dakhlinch: les vidéos dyal bus, camion, moto, w l-vidéo dyal les plaques (dars, bla so2al).

Categories (topic): priority, signs, speed, overtaking, parking, lights, infractions, driver, safety, vehicle, admin.
F l-app: "الامتحانات" fiha les séries + "حسب نوع السؤال" (série dyal 40 so2al men nafs l-category) + stats f l-profil.

## Mapping l Flutter

| Web | Flutter |
|---|---|
| `series.json` | `assets/` + classes `Series`, `Question`, `Answer` |
| `Store` (localStorage) | `shared_preferences` |
| `P` (clés `permis.p.<id>.*`) | box/table wa7ed l kol profil (Hive / sqflite) |
| `readiness()`, `topicStats()`, `buildCustom()` | service Dart pur (testable) |
| state dyal quiz f `app.js` | `ChangeNotifier` / Riverpod / Bloc |
| `VIEWS` (welcome, home, hub, rules, rule-deck, drive-play, tests, sign-series, intro, quiz, results, review, lessons, lesson, signs, sign, infractions, inf-sec, lights, light, lights-sim, lights-table, drive-3d, signs-quiz, signs-result, mistakes, settings, profile, profiles, profile-form) | Widgets (screens, Cupertino) + `Navigator` |
| `Voice` (mp3 mn Gemini, sinon speechSynthesis) | `just_audio` + `flutter_tts` |
| `_t()` (darija / arabic / amazigh) | `intl` + fichiers `.arb` |
| `data/rules.js` | json asset + `RuleDeck` / `RuleCard` |
| `js/drive.js` (canvas) | `flame` (un jeu par niveau) |
| `sw.js` (cache offline) | assets f l-app (déjà offline) |
| `data/signs.js` (svg strings) | assets `.svg` + `flutter_svg` |
| CSS variables | `CupertinoThemeData` (light + dark) |
