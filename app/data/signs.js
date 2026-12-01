/* Road signs (les plaques) — drawn as inline SVG (100x100 viewBox), so no image files are needed.
 * Flutter later: export each `svg` string to an .svg asset and load it with flutter_svg.
 * window.PERMIS_SIGNS = { groups: [{id,title,fr,rule}], signs: [{id,group,name,fr,desc,svg}] }
 */
(() => {
  'use strict';
  const RED = '#d7261e', BLUE = '#1c5cc4', BLACK = '#161616', WHITE = '#ffffff', YELLOW = '#f7c600', GREY = '#9aa0a8';

  /* ---------- drawing helpers ---------- */
  const svg = (body) => `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" direction="ltr" aria-hidden="true">${body}</svg>`;
  const mirror = (s) => `<g transform="translate(100 0) scale(-1 1)">${s}</g>`;
  const rotate = (deg, s) => `<g transform="rotate(${deg} 50 50)">${s}</g>`;
  const stroke = (d, c, w, cap = 'butt') => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="${cap}" stroke-linejoin="round"/>`;
  // Arrow head whose tip is at (x,y), pointing in direction `a` degrees (0 = up, 90 = right).
  const tip = (x, y, a, s, c) => `<polygon points="0,0 ${s * 0.9},${s * 1.5} ${-s * 0.9},${s * 1.5}" transform="translate(${x} ${y}) rotate(${a})" fill="${c}"/>`;
  // Path `d` ending at (ex,ey) heading along (dx,dy), finished with an arrow head.
  const arrow = (d, ex, ey, dx, dy, c, w, s) => {
    const L = Math.hypot(dx, dy), ux = dx / L, uy = dy / L;
    const a = (Math.atan2(ux, -uy) * 180) / Math.PI;
    return stroke(d, c, w) + tip((ex + ux * s * 1.4).toFixed(2), (ey + uy * s * 1.4).toFixed(2), a.toFixed(1), s, c);
  };
  const label = (t, x, y, size, c) => `<text x="${x}" y="${y}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="${size}" fill="${c}">${t}</text>`;
  const slash = () => `<line x1="21" y1="21" x2="79" y2="79" stroke="${RED}" stroke-width="8"/>`;
  const stripes = () => [-10, -5, 0, 5, 10].map((d) => {
    const r = 43, h = Math.sqrt(r * r - d * d), k = Math.SQRT1_2;
    const cx = 50 + d * k, cy = 50 + d * k;
    return `<line x1="${(cx - h * k).toFixed(2)}" y1="${(cy + h * k).toFixed(2)}" x2="${(cx + h * k).toFixed(2)}" y2="${(cy - h * k).toFixed(2)}" stroke="${BLACK}" stroke-width="2"/>`;
  }).join('');

  /* ---------- base shapes ---------- */
  const danger = (inner) => svg(`<polygon points="50,9 94,85 6,85" fill="${WHITE}" stroke="${RED}" stroke-width="9" stroke-linejoin="round"/>${inner}`);
  const prohib = (inner, bg = WHITE) => svg(`<circle cx="50" cy="50" r="44" fill="${bg}" stroke="${RED}" stroke-width="10"/>${inner}`);
  const oblig = (inner) => svg(`<circle cx="50" cy="50" r="46" fill="${BLUE}"/><circle cx="50" cy="50" r="43" fill="none" stroke="${WHITE}" stroke-width="1.5"/>${inner}`);
  const ending = (inner) => svg(`<circle cx="50" cy="50" r="45" fill="${WHITE}" stroke="${BLACK}" stroke-width="2"/>${inner}${stripes()}`);
  const square = (inner) => svg(`<rect x="4" y="4" width="92" height="92" rx="10" fill="${BLUE}"/><rect x="8.5" y="8.5" width="83" height="83" rx="7" fill="none" stroke="${WHITE}" stroke-width="2"/>${inner}`);

  /* ---------- symbols ---------- */
  const walker = (x, y, k, c) => `<g transform="translate(${x} ${y}) scale(${k})" stroke="${c}" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round" fill="none">
    <circle cx="2" cy="-21" r="4.6" fill="${c}" stroke="none"/><path d="M1 -14 L-2 0 L-9 15 M-2 0 L6 7 L7 15 M1 -12 L-8 -5 M1 -12 L8 -4"/></g>`;
  const carRear = (cx, cy, c) => `<g fill="${c}"><path d="M${cx - 8} ${cy - 2} L${cx - 6} ${cy - 11} H${cx + 6} L${cx + 8} ${cy - 2} Z"/>
    <path d="M${cx - 5.5} ${cy - 3} L${cx - 4.2} ${cy - 8.5} H${cx + 4.2} L${cx + 5.5} ${cy - 3} Z" fill="${WHITE}"/>
    <rect x="${cx - 11}" y="${cy - 3}" width="22" height="11" rx="2.5"/><rect x="${cx - 10}" y="${cy + 7}" width="5" height="5" rx="1"/><rect x="${cx + 5}" y="${cy + 7}" width="5" height="5" rx="1"/></g>`;
  const carSide = (cx, cy, c) => `<path d="M${cx - 19} ${cy + 5} V${cy - 2} L${cx - 12} ${cy - 4} L${cx - 6} ${cy - 12} H${cx + 7} L${cx + 12} ${cy - 4} L${cx + 19} ${cy - 2} V${cy + 5} Z" fill="${c}"/>
    <circle cx="${cx - 10}" cy="${cy + 5}" r="4.5" fill="${c}" stroke="${WHITE}" stroke-width="1.5"/><circle cx="${cx + 10}" cy="${cy + 5}" r="4.5" fill="${c}" stroke="${WHITE}" stroke-width="1.5"/>`;
  const roundabout = (cx, cy, r, c, w, s) => [90, 210, 330].map((start) => {
    const a0 = (start * Math.PI) / 180, a1 = ((start - 72) * Math.PI) / 180;
    const x0 = cx + r * Math.cos(a0), y0 = cy + r * Math.sin(a0), x1 = cx + r * Math.cos(a1), y1 = cy + r * Math.sin(a1);
    const d = `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 0 0 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
    return arrow(d, x1, y1, Math.sin(a1), -Math.cos(a1), c, w, s);
  }).join('');
  const turnRight = (c, w, s) => arrow('M40 82 V58 Q40 46 52 46 H54', 54, 46, 1, 0, c, w, s);
  const upArrow = (c) => arrow('M50 84 V40', 50, 40, 0, -1, c, 10, 13);
  const truck = (c) => `<g fill="${c}"><rect x="20" y="36" width="40" height="25" rx="2"/><path d="M62 44 H72 L79 53 V61 H62 Z"/>
    <circle cx="30" cy="64" r="5.5" stroke="${WHITE}" stroke-width="1.5"/><circle cx="44" cy="64" r="5.5" stroke="${WHITE}" stroke-width="1.5"/><circle cx="70" cy="64" r="5.5" stroke="${WHITE}" stroke-width="1.5"/></g>`;
  const bike = (c) => `<g fill="none" stroke="${c}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="29" cy="60" r="11"/><circle cx="71" cy="60" r="11"/><path d="M29 60 L48 60 L64 41 M41 38 L48 60 M29 60 L42 41 L63 41 M37 38 H46 M64 41 L71 60 M60 36 H68"/></g>`;
  const motorway = (c) => `<g fill="none" stroke="${c}" stroke-linecap="round"><path d="M16 36 H84" stroke-width="9"/><path d="M24 36 V46 M76 36 V46" stroke-width="6"/>
    <path d="M30 86 L44 50 M70 86 L56 50" stroke-width="6"/><path d="M50 84 V75 M50 66 V58" stroke-width="4"/></g>`;

  /* ---------- groups ---------- */
  const groups = [
    { id: 'danger', title: 'علامات الخطر', fr: 'Signaux de danger', rule: 'مثلث أبيض بإطار أحمر. كتنبهك أن كاين خطر قدامك: نقص من السرعة وزيد فالانتباه.' },
    { id: 'priority', title: 'علامات الأسبقية', fr: 'Signaux de priorité', rule: 'كتحدد شكون اللي عندو الحق يدوز اللول فملتقى الطرق ولا فالممرات الضيقة.' },
    { id: 'prohibition', title: 'علامات المنع', fr: "Signaux d'interdiction", rule: 'دائرة بإطار أحمر. كتمنع عليك شي حاجة ابتداءً من البلاصة اللي فيها العلامة.' },
    { id: 'end', title: 'علامات نهاية المنع', fr: "Fin d'interdiction", rule: 'دائرة بيضاء فيها خطوط مايلة كحلة. كتعلن أن المنع اللي كان قبل سالا.' },
    { id: 'obligation', title: 'علامات الإجبار', fr: "Signaux d'obligation", rule: 'دائرة زرقاء برسم أبيض. كتفرض عليك تدير شي حاجة (اتجاه، سرعة دنيا...).' },
    { id: 'indication', title: 'علامات الإرشاد', fr: "Signaux d'indication", rule: 'مربع أزرق غالبا. كيعطيك معلومة مفيدة على الطريق ولا على البلاصة.' },
  ];

  /* ---------- signs ---------- */
  const signs = [
    // Danger
    { id: 'curve-right', group: 'danger', name: 'منعرج خطير نحو اليمين', fr: 'Virage à droite', desc: 'الطريق غادي تدور لليمين. نقص من السرعة قبل المنعرج وبقا فالممر ديالك على اليمين.',
      svg: danger(stroke('M41 81 V68 Q41 50 61 44', BLACK, 8)) },
    { id: 'curve-left', group: 'danger', name: 'منعرج خطير نحو اليسار', fr: 'Virage à gauche', desc: 'الطريق غادي تدور لليسار. نقص من السرعة قبل ما تدخل للمنعرج، وما تتجاوزش.',
      svg: danger(mirror(stroke('M41 81 V68 Q41 50 61 44', BLACK, 8))) },
    { id: 'double-curve', group: 'danger', name: 'منعرجات متتالية، الأول نحو اليمين', fr: 'Succession de virages', desc: 'جوج منعرجات ولا كثر ورا بعضياتهم، الأول على اليمين. التجاوز خطير فهاد البلاصة.',
      svg: danger(stroke('M42 82 V73 C42 62 59 64 59 54 C59 44 45 46 45 35', BLACK, 7)) },
    { id: 'crossroads', group: 'danger', name: 'ملتقى طرق، الأسبقية لليمين', fr: 'Intersection avec priorité à droite', desc: 'غادي توصل لملتقى طرق، وخاصك تعطي الأسبقية للعربات اللي جايين من اليمين ديالك.',
      svg: danger(`<rect x="45.5" y="36" width="9" height="44" fill="${BLACK}"/><rect x="30" y="54" width="40" height="9" fill="${BLACK}"/>`) },
    { id: 'other-danger', group: 'danger', name: 'خطر آخر', fr: 'Autres dangers', desc: 'كاين خطر ما عندوش علامة خاصة بيه. غالبا كتكون معاها لوحة صغيرة كتشرح نوع الخطر.',
      svg: danger(`<rect x="45" y="35" width="10" height="31" rx="4" fill="${BLACK}"/><circle cx="50" cy="75" r="5.5" fill="${BLACK}"/>`) },
    { id: 'lights', group: 'danger', name: 'إشارات ضوئية قريبة', fr: 'Feux tricolores', desc: 'قدامك إشارات ضوئية (أحمر، أصفر، أخضر). وجد راسك باش تحبس إلا كان الضو أحمر ولا أصفر.',
      svg: danger(`<rect x="40.5" y="35" width="19" height="45" rx="6" fill="${BLACK}"/><circle cx="50" cy="44" r="5.2" fill="#ff3b30"/><circle cx="50" cy="57.5" r="5.2" fill="#ffb800"/><circle cx="50" cy="71" r="5.2" fill="#2fbf4a"/>`) },
    { id: 'narrow', group: 'danger', name: 'طريق كتضيق من الجانبين', fr: 'Chaussée rétrécie', desc: 'عرض الطريق كينقص. نقص السرعة، وإلا كانت عربة جاية من القدام عطيها الوقت تدوز.',
      svg: danger(stroke('M35 81 V66 L42 54 V36', BLACK, 6) + stroke('M65 81 V66 L58 54 V36', BLACK, 6)) },
    { id: 'bump', group: 'danger', name: 'مخفض السرعة (حدبة)', fr: "Ralentisseur (dos-d'âne)", desc: 'كاين مخفض السرعة فالطريق. نقص السرعة باش ما تفقدش التحكم وما تضرش الطوموبيل.',
      svg: danger(`<path d="M22 78 H35 Q50 50 65 78 H78 V82 H22 Z" fill="${BLACK}"/>`) },
    { id: 'slope', group: 'danger', name: 'منحدر خطير', fr: 'Descente dangereuse', desc: 'هبطة قوية: 10% كتعني 10 متر ديال الهبوط فكل 100 متر. نقص الفيتاس واستعمل فرانة المحرك، وما تبقاش ضاغط على الفران.',
      svg: danger(`<polygon points="24,79 76,79 24,52" fill="${BLACK}"/>${label('10%', 60, 62, 15, BLACK)}`) },
    { id: 'pedestrians', group: 'danger', name: 'تنبيه: ممر للراجلين قريب', fr: 'Passage pour piétons', desc: 'غادي تلقى ممر الراجلين. نقص السرعة وكن مستعد توقف باش تخلي الراجلين يدوزو.',
      svg: danger(walker(50, 58, 0.95, BLACK) + [29, 41, 53, 65].map((x) => `<rect x="${x}" y="76" width="7" height="4" fill="${BLACK}"/>`).join('')) },
    { id: 'children', group: 'danger', name: 'مكان كيدوزو منو الأطفال', fr: 'Endroit fréquenté par les enfants', desc: 'قرب مدرسة ولا بلاصة ديال اللعب. نقص بزاف من السرعة، الدراري الصغار ممكن يخرجو فجأة.',
      svg: danger(walker(42, 62, 0.95, BLACK) + walker(60, 68, 0.7, BLACK)) },
    { id: 'level-barrier', group: 'danger', name: 'ممر سككي بحواجز', fr: 'Passage à niveau avec barrières', desc: 'تقاطع مع سكة التران فيه حواجز. ما تدخلش ملي الحواجز كتهبط ولا الضو الأحمر كيشعل.',
      svg: danger(`<g fill="${BLACK}"><rect x="29" y="58" width="42" height="5"/><rect x="29" y="70" width="42" height="5"/><rect x="32" y="52" width="6" height="28"/><rect x="47" y="52" width="6" height="28"/><rect x="62" y="52" width="6" height="28"/></g>`) },
    { id: 'level-train', group: 'danger', name: 'ممر سككي بدون حواجز', fr: 'Passage à niveau sans barrières', desc: 'تقاطع مع السكة بلا حواجز. نقص السرعة، شوف ليمين وليسار، وما تدوزش حتى تتأكد أن ما كاين حتى تران.',
      svg: danger(`<g fill="${BLACK}"><rect x="33" y="47" width="7" height="10"/><rect x="28" y="56" width="30" height="15" rx="2"/><rect x="56" y="50" width="14" height="21"/><rect x="25" y="71" width="48" height="3"/>
        <circle cx="35" cy="77" r="4.5"/><circle cx="48" cy="77" r="4.5"/><circle cx="63" cy="77" r="4.5"/></g>`) },
    { id: 'slippery', group: 'danger', name: 'طريق زلقة', fr: 'Chaussée glissante', desc: 'الطريق كتزلق (شتا، زيت، غيس...). نقص السرعة، كبر مسافة الأمان، وتفادى الفرانات والدورات القوية.',
      svg: danger(carSide(50, 51, BLACK) + stroke('M40 81 C33 75 47 72 40 65', BLACK, 3.5) + stroke('M60 81 C53 75 67 72 60 65', BLACK, 3.5)) },
    { id: 'two-way', group: 'danger', name: 'طريق ذات اتجاهين', fr: 'Circulation dans les deux sens', desc: 'من بعد طريق ذات اتجاه واحد، غادي تلقى عربات جاية من القدام. بقا على اليمين.',
      svg: danger(arrow('M41 42 V68', 41, 68, 0, 1, BLACK, 6, 6.5) + arrow('M59 81 V55', 59, 55, 0, -1, BLACK, 6, 6.5)) },
    { id: 'roundabout-warning', group: 'danger', name: 'مدار (ملتقى دائري) قريب', fr: 'Carrefour à sens giratoire', desc: 'قدامك مدار. نقص السرعة واحترم علامة الأسبقية اللي فالمدخل ديالو.',
      svg: danger(roundabout(50, 62, 14.5, BLACK, 5, 6)) },

    // Priority
    { id: 'stop', group: 'priority', name: 'قف (STOP)', fr: 'Arrêt obligatoire', desc: 'وقف وقفة كاملة عند الخط، ومن بعد عطي الأسبقية لجميع العربات قبل ما تكمل. الوقوف إجباري واخا الطريق تكون خاوية.',
      svg: svg(`<polygon points="92.5,67.6 67.6,92.5 32.4,92.5 7.5,67.6 7.5,32.4 32.4,7.5 67.6,7.5 92.5,32.4" fill="${RED}"/><polygon points="88.7,66 66,88.7 34,88.7 11.3,66 11.3,34 34,11.3 66,11.3 88.7,34" fill="none" stroke="${WHITE}" stroke-width="2"/>${label('STOP', 50, 60, 27, WHITE)}`) },
    { id: 'yield', group: 'priority', name: 'أفسح الطريق', fr: 'Cédez le passage', desc: 'نقص السرعة وعطي الأسبقية للعربات اللي فالطريق اللي غادي تدخل ليها. ما خاصكش توقف إلا كانت الطريق خاوية.',
      svg: svg(`<polygon points="6,14 94,14 50,90" fill="${WHITE}" stroke="${RED}" stroke-width="9" stroke-linejoin="round"/>`) },
    { id: 'priority-intersection', group: 'priority', name: 'ملتقى طرق نتا فيه صاحب الأسبقية', fr: 'Intersection avec une route non prioritaire', desc: 'فملتقى الطرق الجاي، عندك الأسبقية على العربات اللي جايين من الطرق الثانوية.',
      svg: danger(`<polygon points="45,35 55,35 56,81 44,81" fill="${BLACK}"/><rect x="29" y="57" width="42" height="4" fill="${BLACK}"/>`) },
    { id: 'priority-road', group: 'priority', name: 'طريق ذات أسبقية', fr: 'Route à caractère prioritaire', desc: 'كتبين أنك فطريق عندها الأسبقية فجميع ملتقيات الطرق، حتى لعلامة نهاية الأسبقية.',
      svg: svg(`<polygon points="50,3 97,50 50,97 3,50" fill="${WHITE}" stroke="#444" stroke-width="1.5"/><polygon points="50,17 83,50 50,83 17,50" fill="${YELLOW}"/>`) },
    { id: 'end-priority', group: 'priority', name: 'نهاية الطريق ذات الأسبقية', fr: 'Fin de route prioritaire', desc: 'من هنا ما بقاتش عندك الأسبقية. رجع لقاعدة الأسبقية لليمين إلا ما كانت حتى علامة.',
      svg: svg(`<polygon points="50,3 97,50 50,97 3,50" fill="${WHITE}" stroke="#444" stroke-width="1.5"/><polygon points="50,17 83,50 50,83 17,50" fill="${YELLOW}"/>
        <line x1="29" y1="71" x2="71" y2="29" stroke="${BLACK}" stroke-width="3"/><line x1="25" y1="67" x2="67" y2="25" stroke="${BLACK}" stroke-width="2"/><line x1="33" y1="75" x2="75" y2="33" stroke="${BLACK}" stroke-width="2"/>`) },
    { id: 'priority-oncoming', group: 'priority', name: 'أسبقية على العربات الجاية من القدام', fr: 'Priorité sur la circulation venant en sens inverse', desc: 'فالممر الضيق، نتا اللي عندك الأسبقية (السهم الأبيض)، والعربات الجاية من القدام (السهم الأحمر) خاصهم يتسناوك.',
      svg: square(arrow('M62 84 V44', 62, 44, 0, -1, WHITE, 10, 12) + arrow('M36 20 V56', 36, 56, 0, 1, RED, 7, 8.5)) },

    // Prohibition
    { id: 'no-entry', group: 'prohibition', name: 'ممنوع الدخول', fr: 'Sens interdit', desc: 'ممنوع تدخل لهاد الطريق من هاد الجهة. غالبا كتكون فبداية طريق ذات اتجاه واحد.',
      svg: svg(`<circle cx="50" cy="50" r="46" fill="${RED}"/><rect x="17" y="41" width="66" height="18" fill="${WHITE}"/>`) },
    { id: 'closed', group: 'prohibition', name: 'ممنوع المرور فالاتجاهين', fr: 'Circulation interdite', desc: 'ممنوع على جميع العربات يدوزو من هاد الطريق، فالاتجاهين بجوج.',
      svg: prohib('') },
    { id: 'speed-60', group: 'prohibition', name: 'السرعة القصوى 60 كلم/س', fr: 'Limitation de vitesse', desc: 'ممنوع تفوت 60 كلم فالساعة ابتداءً من هاد العلامة، حتى لعلامة كتلغي التحديد.',
      svg: prohib(label('60', 50, 64, 40, BLACK)) },
    { id: 'no-overtake', group: 'prohibition', name: 'ممنوع التجاوز', fr: 'Interdiction de dépasser', desc: 'ممنوع تتجاوز العربات اللي قدامك، حتى لعلامة نهاية منع التجاوز.',
      svg: prohib(carRear(36, 50, RED) + carRear(64, 50, BLACK)) },
    { id: 'no-right', group: 'prohibition', name: 'ممنوع الدوران نحو اليمين', fr: 'Interdiction de tourner à droite', desc: 'ممنوع تدور لليمين فملتقى الطرق الجاي.',
      svg: prohib(turnRight(BLACK, 8, 10) + slash()) },
    { id: 'no-left', group: 'prohibition', name: 'ممنوع الدوران نحو اليسار', fr: 'Interdiction de tourner à gauche', desc: 'ممنوع تدور لليسار فملتقى الطرق الجاي.',
      svg: prohib(mirror(turnRight(BLACK, 8, 10)) + slash()) },
    { id: 'no-uturn', group: 'prohibition', name: 'ممنوع نصف الدورة (الرجوع)', fr: 'Interdiction de faire demi-tour', desc: 'ممنوع تدير نص دورة باش ترجع فالاتجاه المعاكس.',
      svg: prohib(arrow('M60 80 V48 Q60 33 48 33 Q37 33 37 46 V52', 37, 52, 0, 1, BLACK, 8, 9) + slash()) },
    { id: 'no-horn', group: 'prohibition', name: 'ممنوع استعمال المنبه', fr: 'Signaux sonores interdits', desc: 'ممنوع تضرب الكلاكسون، من غير فحالة خطر حال ما يمكنش تتفاداه.',
      svg: prohib(`<polygon points="27,43 37,43 61,29 61,71 37,57 27,57" fill="${BLACK}"/><rect x="61" y="36" width="6" height="28" fill="${BLACK}"/>` + slash()) },
    { id: 'no-trucks', group: 'prohibition', name: 'ممنوع على الشاحنات', fr: 'Accès interdit aux poids lourds', desc: 'ممنوع على الشاحنات (الوزن الثقيل) يدخلو لهاد الطريق.',
      svg: prohib(truck(BLACK)) },
    { id: 'height', group: 'prohibition', name: 'العلو محدود فـ3,5 متر', fr: 'Hauteur limitée', desc: 'ممنوع تدوز إلا كان العلو ديال العربة (مع الحمولة) كيفوت 3,5 متر. غالبا قبل قنطرة ولا نفق.',
      svg: prohib(`<polygon points="42,18 58,18 50,28" fill="${BLACK}"/><polygon points="42,82 58,82 50,72" fill="${BLACK}"/>${label('3,5m', 50, 58, 20, BLACK)}`) },
    { id: 'no-parking', group: 'prohibition', name: 'الوقوف ممنوع', fr: 'Stationnement interdit', desc: 'ممنوع تخلي الطوموبيل واقفة مدة (stationnement)، ولكن مسموح تتوقف شوية باش يطلع ولا ينزل شي واحد.',
      svg: prohib(slash(), BLUE) },
    { id: 'no-stopping', group: 'prohibition', name: 'التوقف والوقوف ممنوعان', fr: 'Arrêt et stationnement interdits', desc: 'ممنوع تحبس الطوموبيل نهائيا فهاد الجهة ديال الطريق، حتى لشوية.',
      svg: prohib(slash() + '<line x1="79" y1="21" x2="21" y2="79" stroke="' + RED + '" stroke-width="8"/>', BLUE) },

    // End of prohibition
    { id: 'end-all', group: 'end', name: 'نهاية جميع المنوعات', fr: 'Fin de toutes les interdictions', desc: 'كتلغي جميع المنوعات اللي كانت مفروضة على العربات وهي كتسير (السرعة، التجاوز...).',
      svg: ending('') },
    { id: 'end-60', group: 'end', name: 'نهاية تحديد السرعة فـ60', fr: 'Fin de limitation de vitesse', desc: 'سالا التحديد ديال 60 كلم/س. رجع للسرعة القانونية ديال البلاصة اللي نتا فيها.',
      svg: ending(label('60', 50, 64, 40, GREY)) },
    { id: 'end-overtake', group: 'end', name: 'نهاية منع التجاوز', fr: "Fin d'interdiction de dépasser", desc: 'من هنا مسموح ليك ترجع تتجاوز، مع احترام قواعد التجاوز.',
      svg: ending(carRear(36, 50, GREY) + carRear(64, 50, GREY)) },

    // Obligation
    { id: 'go-straight', group: 'obligation', name: 'اتجاه إجباري إلى الأمام', fr: 'Direction obligatoire tout droit', desc: 'خاصك تمشي نيشان، ممنوع تدور لليمين ولا لليسار.',
      svg: oblig(upArrow(WHITE)) },
    { id: 'go-right', group: 'obligation', name: 'اتجاه إجباري نحو اليمين', fr: 'Direction obligatoire à droite', desc: 'فملتقى الطرق الجاي خاصك تدور لليمين.',
      svg: oblig(turnRight(WHITE, 10, 12)) },
    { id: 'go-left', group: 'obligation', name: 'اتجاه إجباري نحو اليسار', fr: 'Direction obligatoire à gauche', desc: 'فملتقى الطرق الجاي خاصك تدور لليسار.',
      svg: oblig(mirror(turnRight(WHITE, 10, 12))) },
    { id: 'keep-right', group: 'obligation', name: 'المرور إجباري على اليمين', fr: 'Contournement obligatoire par la droite', desc: 'خاصك تدوز على اليمين ديال العائق ولا الرصيف اللي فالوسط.',
      svg: oblig(rotate(135, upArrow(WHITE))) },
    { id: 'keep-left', group: 'obligation', name: 'المرور إجباري على اليسار', fr: 'Contournement obligatoire par la gauche', desc: 'خاصك تدوز على اليسار ديال العائق.',
      svg: oblig(rotate(225, upArrow(WHITE))) },
    { id: 'roundabout', group: 'obligation', name: 'ملتقى دائري إجباري', fr: 'Sens giratoire obligatoire', desc: 'خاصك تدور مع المدار فالاتجاه اللي كيبينو السهام (عكس عقارب الساعة).',
      svg: oblig(roundabout(50, 50, 22, WHITE, 7, 8)) },
    { id: 'min-30', group: 'obligation', name: 'السرعة الدنيا 30 كلم/س', fr: 'Vitesse minimale obligatoire', desc: 'ما خاصكش تسوق بأقل من 30 كلم فالساعة، إلا إذا كانت الظروف كتفرض عليك.',
      svg: oblig(label('30', 50, 64, 40, WHITE)) },
    { id: 'bike', group: 'obligation', name: 'ممر إجباري للدراجات', fr: 'Piste obligatoire pour cycles', desc: 'هاد الممر خاص بالدراجات العادية، وأصحاب الدراجات ملزمين يستعملوه.',
      svg: oblig(bike(WHITE)) },

    // Indication
    { id: 'parking', group: 'indication', name: 'موقف السيارات', fr: 'Parking', desc: 'بلاصة مخصصة للوقوف ديال الطوموبيلات.',
      svg: square(label('P', 50, 75, 66, WHITE)) },
    { id: 'hospital', group: 'indication', name: 'مستشفى', fr: 'Hôpital', desc: 'قريب من مستشفى. سوق بهدوء وتفادى استعمال المنبه.',
      svg: square(label('H', 50, 75, 64, WHITE)) },
    { id: 'one-way', group: 'indication', name: 'طريق ذات اتجاه واحد', fr: 'Sens unique', desc: 'الطريق كاملة كتمشي فهاد الاتجاه، ما كاينش اللي جاي من القدام.',
      svg: square(upArrow(WHITE)) },
    { id: 'dead-end', group: 'indication', name: 'طريق مسدودة', fr: 'Impasse', desc: 'هاد الطريق ما عندهاش مخرج من القدام.',
      svg: square(`<rect x="41" y="34" width="18" height="54" fill="${WHITE}"/><rect x="25" y="18" width="50" height="16" fill="${RED}"/>`) },
    { id: 'crossing', group: 'indication', name: 'موقع ممر الراجلين', fr: 'Passage pour piétons (position)', desc: 'كتبين البلاصة بالضبط ديال ممر الراجلين. الراجل اللي داخل للممر عندو الأسبقية.',
      svg: square(`<polygon points="50,15 89,84 11,84" fill="${WHITE}"/>${walker(50, 58, 0.95, BLACK)}` + [28, 40, 52, 64].map((x) => `<rect x="${x}" y="76" width="8" height="4" fill="${BLACK}"/>`).join('')) },
    { id: 'motorway', group: 'indication', name: 'بداية الطريق السيار', fr: "Début d'autoroute", desc: 'من هنا كتبدا الطريق السيار. السرعة القصوى فيها 120 كلم/س، والوقوف فيها ممنوع إلا فالبلايص المخصصة.',
      svg: square(motorway(WHITE)) },
    { id: 'end-motorway', group: 'indication', name: 'نهاية الطريق السيار', fr: "Fin d'autoroute", desc: 'سالات الطريق السيار، رجع لقواعد الطريق العادية والسرعة ديالها.',
      svg: square(motorway(WHITE) + `<line x1="16" y1="84" x2="84" y2="16" stroke="${RED}" stroke-width="7"/>`) },
  ];

  window.PERMIS_SIGNS = { groups, signs };
})();
