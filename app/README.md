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
  data/infractions.js المخالفات والعقوبات (درجات، جنح، نقط، خلاص، محجز، أوراق) -> page infographic
  data/signs-guide.js شنو خاصك دير + رسم (scene) لكل علامة -> popup f page العلامات
  js/i18n.js         اللغات: _t('… {0} …', x) + ترجمة ملفات data فالتحميل (الدارجة هي الأصل)
  data/i18n/ar.js    العربية الفصحى  ┐ مولدين بـ tools/i18n/build.py
  data/i18n/zgh.js   الأمازيغية (تيفيناغ) ┘ من tools/i18n/out/*.json — ما تعدلهمش باليد
  js/drive/          السوقان 3D (three.js من CDN، كيتحمل غير ملي كتحل الصفحة)
    engine.js        World: rendu, physique (bicycle model), HUD (فولان، بيدالات، R/D، P، إشارات)، minimap، صوت
    maneuvers.js     5 مناورات: créneau، bataille، marche arrière، الطلعة، circuit (قموع + STOP)
    city.js          المدينة: علامات حقيقية، ضو، STOP، اتجاه ممنوع، مدرسة، zones ديال الوقوف، قصبة، 🔎 قلب على علامة
    index.js         start(stage, opts) -> World
  data/lights.js      الأضواء: 8 أنواع (رمز الطابلو، إمتى نعم/لا) + 14 حالة (use: yes/opt/no) -> cours + simulateur + tableau
  assets/video1/      tsawer dyal kol so2al (q01.jpg ... q20.jpg)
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
- **المخالفات**: hub b 8 cartes, kol qism f écran bo7do (السابق / الجاي + progress): مخالفة vs جنحة, 3 درجات (غرامات), السرعة, الجنح, رصيد النقط, خلاص الغرامة (flowchart), المركبة (توقيف/محجز/مصادرة), الأوراق.
- **Splash (lancement)**: animation CSS pure (~9 KB, bla librairie): ضو أحمر → برتقالي → أخضر، الطوموبيل كتمشي فطريق 3D والعلامات كيدوزو على الجناب، من بعد كيبان اللوغو. كتبان مرة وحدة فكل lancement (sessionStorage)، tap كيدوزها، و prefers-reduced-motion كيبين غير اللوغو. Markup + script f index.html, style f css/styles.css (v8).
- **السوقان (Conduite 3D)**: three.js 0.170 via importmap (jsdelivr)، كيتحمل بـ import() غير فهاد الصفحة. المناورات: ملي كدير حركة غالطة (ضربتي، رجعتي للور فالطلعة، تبدال بزاف ديال الفيتاسات…) الطوموبيل كتطفى ونعطيوك علاش + نصائح، والنجوم كيتسجلو فـ profile (drive.best). المدينة: ملي كتخالف شي علامة (وقفتي فين ممنوع، حرقتي الضو، ما وقفتيش فـ STOP، دخلتي فاتجاه ممنوع، سرعة حدا المدرسة…) كتبان بطاقة فيها العلامة، البداية ↑ والنهاية ↓، والعلامات كيتضاوو فـ 3D وفالخريطة. `?debug` فالرابط كيعطي `window.__drv` للتجارب.
- **علامات المرور**: page wa7da: chips (الكل / الخطر / الأسبقية / المنع…) b l3adad, kol famille b rasha. Tap 3la 3alama -> popup m anime (ta7t wla fo9 3la 7sab l blassa) fih l ma3na, rasm dyal la situation (tomobil + tri9) w "شنو خاصك دير"; kaytsedd ila tapiti bra, scrollity l page wla Escape.
- **الأضواء**: hub (8 أنواع b rmouz dyal tableau de bord) → page l kol ضو (rasm dyal la situation, إمتى تشعلو / إمتى لا) → simulateur (ختار الحالة: الليل، الضباب، الثلج، النفق، الطريق المبلولة… w chouf chno ycha3el) → جدول كامل (الحالات × الأضواء). Hadi hiya l9alib li nkhdmo bih f les autres thèmes.
- **أخطائي**: les questions w les plaques li ghlatti fihom, b bouton "راجع".
- **الملف (Profil)**: f l-awel l-user kaysawb profil (smiya + icône). Momkin bzaf dyal les profils f nafs l-telephone, kol wa7ed b les résultats dyalo.
- **Dashboard dyal l-profil**: نقاط + المستوى, الجاهزية للامتحان (%) + statut (ما بديتيش / مازال بعيد / فالطريق / قريب توجد / واجد للامتحان), "شنو خاصك باش تنجح", graphique dyal les examens, نقاط الضعف, w mastery dyal kol mawdou3 (مواضيع الامتحان + أنواع العلامات).
- **امتحان مخصص**: 20 so2al mkhtarin 3la 7sab l-a5ta2 w l-mawadi3 d3ifa w les questions jdad (fih 7ta les plaques).
- Back dyal navigateur/telephone khdam (history).

### Kifach kat7seb الجاهزية
- Kol jawab kayt2ajjel (`items`: a5er 5 dyal l-mo7awalat l kol so2al/3alama). Mastery = moyenne dyal a5er 3.
- `knowledge` = moyenne dyal mastery 3la ga3 les questions + les plaques (li ma jarrbtich = 0).
- Score = 50% moyenne dyal a5er 5 examens b l-wa9t + 40% knowledge + 10% dorouss. Bla examen, score max 60%.
- **واجد** ghir ila: ≥ 3 examens, najja7 f 2 men a5er 3, moyenne ≥ 80%, knowledge ≥ 70%, w 7ta mawdou3 dyal l-imti7an ta7t 70%.
- Kol so2al f `series.json` 3ndo `topic`: priority, signs, speed, infractions, driver, vehicle.

Tlanci b Python 3la Mac: `python3 -m http.server 8080` men dossier `app/`.

## Les questions (20 vidéos de la chaîne)

Pipeline f `tools/youtube/` (Mac):

```bash
cd tools/youtube && npm install
node scrape.mjs list 20        # out/videos.json  (a5er 20 vidéo)
node scrape.mjs transcripts    # out/transcripts/<id>.json
```
- `curated/<youtubeId>.json`: les questions mkhtarin men l-transcription (so2al, ajwiba, jawab s7i7, charh, **topic**).
  `needsImage: true` = so2al khass bih tswira dyal l-video (kaytsenna l-fichier dyal l-video). `skip: true` = so2al m3awed f video okhra.
- `python3 build-series.py` -> `app/data/series.json` + `series.js`: categories, questions, **séries dyal 40 so2al** (32 bach tnja7).
- Tsawer: 7ett les MP4 (YouTube Studio → Télécharger) f `videos/` w dir `python3 attach-frames.py` mn ba3d `build-series.py`.

Categories (topic): priority, signs, speed, overtaking, parking, lights, infractions, driver, safety, vehicle, admin.
F l-app: "الامتحانات" fiha les séries + "حسب نوع السؤال" (série dyal 40 so2al men nafs l-category) + stats f l-profil.

## Les questions dyalna (originales)

`tools/original/questions.json`: so2alat ktebnahom 7na (ماشي منقولين), 10 l kol wa7ed: priority, overtaking, parking, lights → **السلسلة 6**.
- Kol so2al fih tswira 3ndo `photo` (chno khass ytsawer) + sketch mo2a9at `app/assets/original/<id>.svg` (`python3 tools/original/sketch.py`).
- F l-app, ta7t l-sketch kayban "📷 صورة مؤقتة: ..." bach t3ref chno tsawer. Liste kamla: `tools/original/PHOTOS.md`.
- Mlli tsawer: 7ett `app/assets/original/<id>.jpg`, zid `"image": "assets/original/<id>.jpg"` f questions.json, w run `python3 tools/youtube/build-series.py`.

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
- **اللغات (الدارجة / العربية / ⵜⴰⵎⴰⵣⵉⵖⵜ)**: النص الأصلي فالكود وفـ data مكتوب بالدارجة. كل جملة فالواجهة داخل `_t('… {0} …', x)`؛ js/i18n.js كيحمل غير القاموس ديال اللغة المختارة (data/i18n/<lang>.js) وكيترجم ملفات data فالبلاصة. الأمازيغية مكتوبة فـ tools/i18n/out بالحروف اللاتينية ديال IRCAM وكتتحول لتيفيناغ أوتوماتيكيا (والصفحة كتولي LTR). تبديل اللغة: الإعدادات أو أول شاشة، وكيعاود يحمل الصفحة.
  - زدتي نص جديد؟ `python3 tools/i18n/build.py extract` (نصوص الواجهة) و `node tools/i18n/extract-data.js` (نصوص data)، ترجم الناقص فـ tools/i18n/out، ومن بعد `python3 tools/i18n/build.py`. النص اللي ما عندوش ترجمة كيبان بالدارجة، و `PERMIS_I18N.missing` فالكونسول كيعطيك اللائحة.
  - المصطلحات: tools/i18n/GLOSSARY.md.
