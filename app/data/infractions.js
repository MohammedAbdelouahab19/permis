/* Infractions & sanctions (المخالفات والعقوبات) — data for the infographic page.
 * Every figure here matches the explanations of the "infractions" / "admin" questions in series.json.
 * Flutter later: same structure as a JSON asset + an Infractions model.
 *
 * Consequence kinds (k): fine | points | suspend | keep (license kept) | stop (vehicle immobilised)
 *                        | pound (fourrière) | seize (confiscation) | jail | ban (no exam) | ok (nothing)
 */
window.PERMIS_INFRACTIONS = {
  // 1) Contravention vs délit
  compare: {
    contravention: {
      title: 'مخالفة', fr: 'Contravention',
      points: [
        'خطأ "عادي" فالسياقة ولا فالأوراق.',
        'غرامة تصالحية: كتخلصها فالحين ولا خلال 30 يوم.',
        '3 درجات: الأولى هي الأخطر.',
        'خصم النقط: من 0 حتى 4 نقط.',
      ],
    },
    delit: {
      title: 'جنحة', fr: 'Délit',
      points: [
        'خطأ خطير: كيتحكم فيه القاضي (المحكمة).',
        'غرامة كبيرة + ممكن الحبس.',
        'توقيف ولا سحب رخصة السياقة.',
        'خصم النقط: من 2 حتى 14 نقطة.',
      ],
    },
  },

  // 2) The 3 classes of contraventions
  classes: [
    {
      n: 1, title: 'الدرجة الأولى', fr: '1re classe', color: '#dc2b2b',
      min: 700, max: 1400, points: 'حتى 4 نقط',
      examples: [
        { t: 'ما وقفتيش فـ«قف»', p: 4 },
        { t: 'الضو الأحمر', p: 4 },
        { t: 'الخط المتصل', p: 4 },
        { t: 'الاتجاه الممنوع', p: 4 },
        { t: 'السرعة فوق 31 حتى 49 كلم/س', p: 4 },
        { t: 'بلا فحص تقني', p: 3, note: 'توقيف المركبة' },
      ],
    },
    {
      n: 2, title: 'الدرجة الثانية', fr: '2e classe', color: '#e8590c',
      min: 500, max: 1000, points: 'نقطة وحدة',
      examples: [
        { t: 'السائق ما رابطش الحزام', p: 1 },
        { t: 'التكلم فالهاتف أثناء السياقة', p: 1, note: 'التكرار فعام: الغرامة ×2' },
      ],
    },
    {
      n: 3, title: 'الدرجة الثالثة', fr: '3e classe', color: '#d99a00',
      min: 300, max: 600, points: 'بلا نقط',
      examples: [
        { t: 'السرعة فوق بأقل من 20 كلم/س', p: 0 },
        { t: 'بلا كلاكسون ولا خاسر', p: 0 },
      ],
    },
  ],

  // 3) Speed excess bands (km/h above the limit)
  speed: [
    { from: '0', to: '19', label: 'أقل من 20', verdict: 'درجة 3', points: 'بلا نقط', color: '#d99a00' },
    { from: '20', to: '30', label: '20 – 30', verdict: 'مخالفة', points: 'كيبدا خصم النقط', color: '#e8590c' },
    { from: '31', to: '49', label: '31 – 49', verdict: 'درجة 1', points: '−4 نقط', color: '#dc2b2b' },
    { from: '50', to: '+', label: '50 وكثر', verdict: 'جنحة', points: 'المحكمة', color: '#7b2cbf' },
  ],

  // 4) Major délits
  delits: [
    {
      id: 'alcohol', title: 'السياقة فحالة سكر', icon: 'glass',
      sub: 'الهواء ≥ 0,10 ملغ/ل · الدم ≥ 0,20 غ/ل',
      cons: [
        { k: 'points', t: '−6 نقط' },
        { k: 'fine', t: '5.000 – 10.000 درهم' },
        { k: 'suspend', t: 'توقيف الرخصة 6 شهور – عام' },
        { k: 'jail', t: 'ممكن الحبس' },
      ],
      note: 'ما كاينش إلغاء الرخصة.',
    },
    {
      id: 'wrongway', title: 'الاتجاه المعاكس فالطريق السيار', icon: 'wrongway',
      cons: [
        { k: 'points', t: '−4 نقط' },
        { k: 'fine', t: '4.000 – 8.000 درهم' },
        { k: 'suspend', t: 'توقيف الرخصة شهر – 3 شهور' },
      ],
      note: 'ماشي توقيف المركبة.',
    },
    {
      id: 'plates', title: 'مركبة بلا لوحات التسجيل', icon: 'plate',
      cons: [
        { k: 'fine', t: '2.000 – 12.000 درهم' },
        { k: 'pound', t: 'المحجز' },
      ],
      note: 'اللوحات المزورة = مصادرة المركبة.',
    },
    {
      id: 'category', title: 'رخصة ما كتناسبش مع الصنف', icon: 'card',
      sub: 'بحال السياقة بلا رخصة',
      cons: [
        { k: 'fine', t: '2.000 – 4.000 درهم' },
        { k: 'ban', t: 'الحرمان من الرخصة حتى 3 شهور' },
        { k: 'stop', t: 'توقيف المركبة' },
      ],
      note: 'بلا خصم النقط وبلا محجز.',
    },
    {
      id: 'fakelicense', title: 'رخصة السياقة مزورة', icon: 'card',
      cons: [
        { k: 'jail', t: 'الحبس حتى 3 سنين' },
        { k: 'ban', t: 'ممنوع من الامتحان حتى 3 سنين' },
      ],
      note: 'اللي ساق بها بلا ما يعرف: المنع عامين.',
    },
    {
      id: 'fakect', title: 'فحص تقني مزور', icon: 'doc',
      cons: [
        { k: 'pound', t: 'المحجز فالحين' },
        { k: 'fine', t: 'غرامة مالية' },
      ],
      note: 'بلا خصم النقط وبلا مصادرة.',
    },
    {
      id: 'injury', title: 'حادثة فيها أضرار خطيرة', icon: 'crash',
      cons: [
        { k: 'fine', t: 'غرامة حتى 3.000 درهم' },
      ],
    },
    {
      id: 'homicide', title: 'حادثة فيها قتل + حالة سكر', icon: 'crash',
      cons: [
        { k: 'jail', t: 'عقوبة حبسية' },
        { k: 'fine', t: 'حتى 60.000 درهم' },
      ],
      note: 'القتل غير العمدي: الدورة التكوينية إجبارية.',
    },
  ],

  // 5) Points
  points: {
    newDriver: 20, normal: 30, probationYears: 2,
    maxLoss: [
      { v: 8, t: 'عدة مخالفات فمرة وحدة' },
      { v: 14, t: 'عدة مخالفات + جنحة' },
      { v: 16, t: 'عدة جنح + القتل غير العمدي' },
    ],
    recover: [
      { when: 'عام بلا مخالفة', gain: '+4 نقط' },
      { when: 'عامين بلا مخالفة', gain: 'كتولي 12', note: 'إلا كان الرصيد أقل من 8' },
      { when: '3 سنين بلا مخالفة', gain: '30 كاملة' },
      { when: 'دورة فالسلامة الطرقية', gain: '+4 نقط', note: '3 سنين على الأقل بين جوج دورات' },
    ],
    zero: [
      'الرخصة كتتلغى',
      'سلم الرخصة',
      'دورة فالسلامة الطرقية',
      'تسنى 6 شهور',
      'عاود دوز الامتحان',
    ],
    courseRequired: [
      'إلا ضاعو ثلثي النقط فالفترة الاختبارية',
      'إلا تسببتي فحادثة فيها قتل غير عمدي',
      'إلا ضاعو جميع النقط',
    ],
  },

  // 6) Paying the fine
  pay: {
    how: ['نقدا (بالفلوس)', 'شيك باسم صاحب المخالفة'],
    notHow: 'شيك باسم واحد من الركاب',
  },

  // 7) What happens to the vehicle
  vehicle: [
    {
      k: 'stop', title: 'توقيف المركبة', fr: 'Immobilisation',
      desc: 'الطوموبيل كتبقى فبلاصتها وما تتحركش حتى تصلح المشكل.',
      items: ['بلا فحص تقني', 'رخصة ما كتناسبش مع الصنف'],
    },
    {
      k: 'pound', title: 'المحجز', fr: 'Fourrière',
      desc: 'الطوموبيل كتمشي للمحجز وكتخلص الديباناج والمحجز.',
      items: ['بلا شهادة التأمين', 'بلا البطاقة الرمادية', 'فحص تقني مزور', 'بلا لوحات التسجيل', 'تخليتي عليها فالطريق'],
    },
    {
      k: 'seize', title: 'المصادرة', fr: 'Confiscation',
      desc: 'الطوموبيل كتولي ديال الدولة.',
      items: ['لوحات التسجيل مزورة'],
    },
  ],

  // 8) Documents to show at a road check
  docs: [
    { t: 'رخصة السياقة', need: true },
    { t: 'البطاقة الرمادية', need: true },
    { t: 'شهادة التأمين', need: true },
    { t: 'الفحص التقني', need: true, note: 'إلا فاتت الطوموبيل 5 سنين' },
    { t: 'بيان رصيد النقط', need: false },
  ],
};
