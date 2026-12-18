# Permis B — prototype web (HTML/CSS/JS)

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
  css/styles.css      design tokens (couleurs, radius...) -> ThemeData f Flutter
  js/app.js           Store (localStorage) + logique quiz + écrans
  data/series.json    SOURCE dyal les questions (hada li ghadi ykhdem bih Flutter)
  data/series.js      généré mn series.json (bach l-app tkhdem b file://)
  data/signs.js       les plaques (52 علامة) mrsoumin b SVG + groupes (خطر، منع، إجبار...)
  data/lessons.js     les cours (9 دروس) b blocks: p / h / list / tip / warn / signs
  assets/videos/      tsawer dyal les questions (dossier l kol vidéo: q01.jpg, q02.jpg...)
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

- **Accueil**: l-user kaykhtar l-qism: الامتحانات · الدروس · علامات المرور · امتحان العلامات · أخطائي (+ الإعدادات f l-header). Thème **fatih (light) par défaut**.
- **الامتحانات (Tests)**: les séries, mode امتحان (30 tanya l kol so2al, 1-4 + تصحيح + موافق) w mode تدريب (correction + charh + lien l-video).
- **Natija**: score /20 (najja7 ≥ 16), review dyal kol so2al, "3awed l-ghaltin".
- **الدروس (Cours)**: dorouss qsar, kol dars fih l-plaques li 3endhom 3ela9a.
- **علامات المرور (Les plaques)**: 6 groupes → grille → détail dyal l-3alama (smiya b l-3arbia + français + charh).
- **امتحان العلامات**: 10 3alamat 3achwa2iya, 4 ikhtiyarat (ola ghir groupe wa7ed).
- **أخطائي**: les questions w les plaques li ghlatti fihom, b bouton "راجع".
- **الملف (Profil)**: f l-awel l-user kaysawb profil (smiya + icône). Momkin bzaf dyal les profils f nafs l-telephone, kol wa7ed b les résultats dyalo.
- **Dashboard dyal l-profil**: نقاط + المستوى, الجاهزية للامتحان (%) + statut + ch7al mn catégorie مزيان / متوسط / عيان / باقي, "شنو خاصك تريقل", graphique dyal les examens, نقاط الضعف, w mastery dyal kol mawdou3 (مواضيع الامتحان + أنواع العلامات).
- **امتحان مخصص**: 20 so2al mkhtarin 3la 7sab l-a5ta2 w l-mawadi3 d3ifa w les questions jdad (fih 7ta les plaques).
- Back dyal navigateur/telephone khdam (history).

### Kifach kat7seb الجاهزية
- Kol jawab kayt2ajjel (`items`: a5er 5 dyal l-mo7awalat l kol so2al/3alama). Mastery = moyenne dyal a5er 3.
- Kol catégorie (11 dyal les questions + 6 dyal les plaques) 3ndha niveau (`topicLevel()`): ما جربتيش / عاد بديتي / عيان (<50%) / متوسط (<80%) / مزيان (≥80%) / ممتاز (≥90%).
  "مزيان" khassha ness dyal les questions dyal l-catégorie mjarrbin (`enoughRatio`, 3la l-a9al `enoughMin`), machi ghir jawab wa7ed.
- % = moyenne dyal les catégories (mastery × ch7al jarrbti mn l-catégorie).
- **راك مزيان، واجد** ghir ila ga3 les catégories مزيان/ممتاز, w moyenne dyal a5er 5 examens b l-wa9t (ila kaynin) ≥ 80%.
- Statuts: ما بديتيش, عاد بديتي (< 30 so2al), باقي عيان (< 50%), متوسط (< 70%), غادي مزيان, قريب توجد, واجد. L-ma9souma "شنو خاصك تريقل" katsemmi les catégories d3ifa.
- Kol so2al f `series.json` 3ndo `topic` (11 catégorie, chouf lte7t).

### Les animations
- `render('forward' | 'back')`: l-page l-9dima katkhrej w l-jdida katdkhel (RTL). `render('step')`: ghir l-contenu kayt7errek (so2al, dars, 3alama).
- Bla `motion` f les réglages, kantb3o l-appareil (`prefers-reduced-motion` -> fade khfif). L-user y9der ybeddel mn الإعدادات > انيماسيون كاملة.

Tlanci b Python 3la Mac: `python3 -m http.server 8080` men dossier `app/`.

## Les questions (1409 so2al mn 113 vidéo dyal la chaîne)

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
  mor b3dou. Kol so2al kayn f série wa7da 3la l-a9al. L-id dyal série fih hash dyal l-contenu (ila tbeddlat, l-best score l-9dim ma kayb9ach).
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
| `VIEWS` (home, tests, quiz, results, review, lessons, lesson, signs, sign-group, sign, signs-quiz, signs-result, mistakes, settings) | Widgets (screens) + `Navigator` |
| `data/signs.js` (svg strings) | assets `.svg` + `flutter_svg` |
| CSS variables | `ThemeData` (light + dark) |
