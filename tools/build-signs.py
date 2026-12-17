#!/usr/bin/env python3
"""Builds app/data/signs.js from the sign texts below + assets/signs/manifest.json (source & license of each image).

The images are the official Moroccan road signs from Wikimedia Commons ("MA road sign NNN.svg"); where Morocco uses
the same sign as France, the French file is used (as on Wikipedia's "Road signs in Morocco" page).
Usage:  python3 app/tools/build-signs.py
"""
import json
from pathlib import Path

APP = Path(__file__).resolve().parent.parent
MANIFEST = json.loads((APP / 'assets/signs/manifest.json').read_text(encoding='utf-8'))

GROUPS = [
    ('danger', 'علامات الخطر', 'Signaux de danger', 'مثلث أبيض بإطار أحمر. كتنبهك أن كاين خطر قدامك: نقص من السرعة وزيد فالانتباه.'),
    ('priority', 'علامات الأسبقية', 'Signaux de priorité', 'كتحدد شكون اللي عندو الحق يدوز اللول فملتقى الطرق ولا فالممرات الضيقة.'),
    ('prohibition', 'علامات المنع', "Signaux d'interdiction", 'دائرة بإطار أحمر. كتمنع عليك شي حاجة ابتداءً من البلاصة اللي فيها العلامة.'),
    ('end', 'علامات نهاية المنع', "Fin d'interdiction", 'دائرة بيضاء فيها خطوط مايلة. كتعلن أن المنع اللي كان قبل سالا.'),
    ('obligation', 'علامات الإجبار', "Signaux d'obligation", 'دائرة زرقاء برسم أبيض. كتفرض عليك تدير شي حاجة (اتجاه، سرعة دنيا...).'),
    ('indication', 'علامات الإرشاد', "Signaux d'indication", 'مربع أزرق غالبا. كيعطيك معلومة مفيدة على الطريق ولا على البلاصة.'),
]

# id: (group, name_ar, name_fr, explanation)  — id is also the image file name: assets/signs/<id>.svg
SIGNS = {
    # Danger
    'curve-right': ('danger', 'منعرج خطير نحو اليمين', 'Virage à droite', 'الطريق غادي تدور لليمين. نقص من السرعة قبل المنعرج وبقا فالممر ديالك على اليمين.'),
    'curve-left': ('danger', 'منعرج خطير نحو اليسار', 'Virage à gauche', 'الطريق غادي تدور لليسار. نقص من السرعة قبل ما تدخل للمنعرج، وما تتجاوزش.'),
    'double-curve': ('danger', 'منعرجات متتالية، الأول نحو اليمين', 'Succession de virages (le 1er à droite)', 'جوج منعرجات ولا كثر ورا بعضياتهم، الأول على اليمين. التجاوز خطير فهاد البلاصة.'),
    'double-curve-left': ('danger', 'منعرجات متتالية، الأول نحو اليسار', 'Succession de virages (le 1er à gauche)', 'جوج منعرجات ولا كثر ورا بعضياتهم، الأول على اليسار. نقص السرعة وما تتجاوزش.'),
    'slope': ('danger', 'منحدر خطير (هبطة)', 'Descente dangereuse', 'هبطة قوية: 10% كتعني 10 متر ديال الهبوط فكل 100 متر. نقص الفيتاس واستعمل فرانة المحرك، وما تبقاش ضاغط على الفران.'),
    'climb': ('danger', 'عقبة قوية (طلعة)', 'Montée à forte inclinaison', 'طلعة قوية. استعمل فيتاس مناسبة، وما تتجاوزش قرب القمة حيت ما كتشوفش اللي جاي من القدام.'),
    'narrow': ('danger', 'الطريق كتضيق من الجانبين', 'Chaussée rétrécie', 'عرض الطريق كينقص من الجهتين. نقص السرعة، وإلا كانت عربة جاية من القدام عطيها الوقت تدوز.'),
    'narrow-right': ('danger', 'الطريق كتضيق من اليمين', 'Chaussée rétrécie par la droite', 'الطريق كتضيق من جهة اليمين. نقص السرعة ووجد راسك تقرب شوية للوسط بحذر.'),
    'narrow-left': ('danger', 'الطريق كتضيق من اليسار', 'Chaussée rétrécie par la gauche', 'الطريق كتضيق من جهة اليسار. انتبه للعربات اللي جاية من القدام.'),
    'cassis': ('danger', 'حفرة ولا حدبة فالطريق', "Cassis ou dos-d'âne", 'الطريق فيها حفرة (cassis) ولا حدبة طبيعية. نقص السرعة باش ما تفقدش التحكم.'),
    'bump': ('danger', 'مخفض السرعة', "Ralentisseur type dos-d'âne", 'كاين مخفض السرعة (ضوضان) مصنوع فالطريق. نقص السرعة بزاف قبل ما توصل ليه.'),
    'slippery': ('danger', 'طريق زلقة', 'Chaussée glissante', 'الطريق كتزلق (شتا، زيت، غيس...). نقص السرعة، كبر مسافة الأمان، وتفادى الفرانات والدورات القوية.'),
    'gravel': ('danger', 'تطاير الحصى', 'Projection de gravillons', 'كاين الحصى فوق الطريق ويقدر يطير ويضرب الزاج. نقص السرعة وكبر المسافة مع اللي قدامك.'),
    'rocks': ('danger', 'خطر سقوط الأحجار', 'Risque de chutes de pierres', 'ممكن تطيح الحجر من الجبل على الطريق. نقص السرعة وكن مستعد توقف.'),
    'pedestrians': ('danger', 'تنبيه: ممر للراجلين قريب', 'Passage pour piétons', 'غادي تلقى ممر الراجلين. نقص السرعة وكن مستعد توقف باش تخلي الراجلين يدوزو.'),
    'children': ('danger', 'مكان كيدوزو منو الأطفال', 'Endroit fréquenté par les enfants', 'قرب مدرسة ولا بلاصة ديال اللعب. نقص بزاف من السرعة، الدراري الصغار ممكن يخرجو فجأة.'),
    'cyclists': ('danger', 'خروج الدراجات', 'Débouché de cyclistes', 'ممكن يخرجو أصحاب البشكليطات ولا الموطورات الصغار من جنب الطريق. انتبه ونقص السرعة.'),
    'animals': ('danger', 'مرور الحيوانات الأليفة', "Passage d'animaux domestiques", 'ممكن تلقى البهايم (بقر، غنم...) كيقطعو الطريق. نقص السرعة وما تضربش الكلاكسون بزاف.'),
    'wild-animals': ('danger', 'مرور الحيوانات المتوحشة', "Passage d'animaux sauvages", 'منطقة فيها حيوانات متوحشة ممكن تخرج فجأة، خصوصا فالليل. نقص السرعة.'),
    'lights': ('danger', 'إشارات ضوئية قريبة', 'Annonce de feux tricolores', 'قدامك إشارات ضوئية (أحمر، أصفر، أخضر). وجد راسك باش تحبس إلا كان الضو أحمر ولا أصفر.'),
    'wind': ('danger', 'رياح جانبية', 'Vent latéral', 'كاين ريح قوي من الجنب. شد الفولان مزيان ونقص السرعة، خصوصا ملي كتخرج من نفق ولا كتجاوز شاحنة.'),
    'two-way': ('danger', 'طريق ذات اتجاهين', 'Circulation dans les deux sens', 'من بعد طريق ذات اتجاه واحد، غادي تلقى عربات جاية من القدام. بقا على اليمين.'),
    'other-danger': ('danger', 'خطر آخر', 'Autres dangers', 'كاين خطر ما عندوش علامة خاصة بيه. غالبا كتكون معاها لوحة صغيرة كتشرح نوع الخطر.'),
    'level-barrier': ('danger', 'ممر سككي بحواجز', 'Passage à niveau avec barrières', 'تقاطع مع سكة التران فيه حواجز. ما تدخلش ملي الحواجز كتهبط ولا الضو الأحمر كيشعل.'),
    'level-train': ('danger', 'ممر سككي بدون حواجز', 'Passage à niveau sans barrières', 'تقاطع مع السكة بلا حواجز. نقص السرعة، شوف ليمين وليسار، وما تدوزش حتى تتأكد أن ما كاين حتى تران.'),
    'tramway': ('danger', 'تقاطع مع سكة الطرامواي', 'Traversée de voies de tramway', 'الطريق كتقطع سكة الطرامواي. الطرامواي ما يقدرش يحبس بسرعة، شوف مزيان قبل ما تدوز.'),
    'works': ('danger', 'أشغال فالطريق', 'Travaux', 'كاينين أشغال فالطريق (علامة مؤقتة، لونها أصفر). نقص السرعة وتبع الإشارات المؤقتة والعمال.'),
    # Priority
    'stop': ('priority', 'قف (مكتوبة بالعربية)', 'Arrêt obligatoire (STOP)', 'وقف وقفة كاملة عند الخط، ومن بعد عطي الأسبقية لجميع العربات قبل ما تكمل. الوقوف إجباري واخا الطريق تكون خاوية.'),
    'stop-latin': ('priority', 'قف (مكتوبة STOP)', 'Arrêt obligatoire (STOP)', 'نفس علامة "قف" ولكن مكتوبة بالحروف اللاتينية. وقف وقفة كاملة عند الخط وعطي الأسبقية للجميع.'),
    'yield': ('priority', 'أفسح الطريق', 'Cédez le passage', 'نقص السرعة وعطي الأسبقية للعربات اللي فالطريق اللي غادي تدخل ليها. ما خاصكش توقف إلا كانت الطريق خاوية.'),
    'crossroads': ('priority', 'ملتقى طرق، الأسبقية لليمين', 'Intersection avec priorité à droite', 'غادي توصل لملتقى طرق، وخاصك تعطي الأسبقية للعربات اللي جايين من اليمين ديالك.'),
    'priority-intersection': ('priority', 'ملتقى طرق نتا فيه صاحب الأسبقية', 'Intersection avec une route de moindre importance', 'فملتقى الطرق الجاي، عندك الأسبقية على العربات اللي جايين من الطرق الثانوية.'),
    'roundabout-warning': ('priority', 'مدار (ملتقى دائري) قريب', 'Carrefour à sens giratoire', 'قدامك مدار. نقص السرعة، والعربات اللي داخل المدار عندهم الأسبقية إلا كانت علامة "أفسح الطريق" فالمدخل.'),
    'priority-road': ('priority', 'طريق ذات أسبقية', 'Route à caractère prioritaire', 'كتبين أنك فطريق عندها الأسبقية فجميع ملتقيات الطرق، حتى لعلامة نهاية الأسبقية.'),
    'end-priority': ('priority', 'نهاية الطريق ذات الأسبقية', 'Fin de route prioritaire', 'من هنا ما بقاتش عندك الأسبقية. رجع لقاعدة الأسبقية لليمين إلا ما كانت حتى علامة.'),
    'yield-oncoming': ('priority', 'عطي الأسبقية للعربات الجاية من القدام', 'Cédez le passage à la circulation venant en sens inverse', 'فالممر الضيق، خاصك تخلي العربات اللي جاية من القدام يدوزو اللول، ومن بعد كمل.'),
    'priority-oncoming': ('priority', 'عندك الأسبقية على العربات الجاية من القدام', 'Priorité par rapport à la circulation venant en sens inverse', 'فالممر الضيق، نتا اللي عندك الأسبقية، والعربات الجاية من القدام خاصهم يتسناوك.'),
    # Prohibition
    'no-entry': ('prohibition', 'ممنوع الدخول', 'Sens interdit', 'ممنوع تدخل لهاد الطريق من هاد الجهة. غالبا كتكون فبداية طريق ذات اتجاه واحد.'),
    'closed': ('prohibition', 'ممنوع المرور فالاتجاهين', 'Circulation interdite dans les deux sens', 'ممنوع على جميع العربات يدوزو من هاد الطريق، فالاتجاهين بجوج.'),
    'speed-60': ('prohibition', 'السرعة القصوى 60 كلم/س', 'Limitation de vitesse (60 km/h)', 'ممنوع تفوت 60 كلم فالساعة ابتداءً من هاد العلامة، حتى لعلامة كتلغي التحديد.'),
    'no-overtake': ('prohibition', 'ممنوع التجاوز', 'Interdiction de dépasser', 'ممنوع تتجاوز العربات ذات المحرك اللي قدامك، حتى لعلامة نهاية منع التجاوز.'),
    'no-right': ('prohibition', 'ممنوع الدوران نحو اليمين', 'Interdiction de tourner à droite', 'ممنوع تدور لليمين فملتقى الطرق الجاي.'),
    'no-left': ('prohibition', 'ممنوع الدوران نحو اليسار', 'Interdiction de tourner à gauche', 'ممنوع تدور لليسار فملتقى الطرق الجاي.'),
    'no-uturn': ('prohibition', 'ممنوع نصف الدورة (الرجوع)', 'Interdiction de faire demi-tour', 'ممنوع تدير نص دورة باش ترجع فالاتجاه المعاكس.'),
    'no-horn': ('prohibition', 'ممنوع استعمال المنبه', 'Signaux sonores interdits', 'ممنوع تضرب الكلاكسون، من غير فحالة خطر حال ما يمكنش تتفاداه.'),
    'no-trucks': ('prohibition', 'ممنوع على شاحنات البضائع', 'Accès interdit aux véhicules de transport de marchandises', 'ممنوع على الشاحنات ديال نقل البضائع يدخلو لهاد الطريق.'),
    'height': ('prohibition', 'العلو محدود فـ4,5 متر', 'Hauteur limitée', 'ممنوع تدوز إلا كان العلو ديال العربة (مع الحمولة) كيفوت الرقم المكتوب (هنا 4,5 متر). غالبا قبل قنطرة ولا نفق.'),
    'no-parking': ('prohibition', 'الوقوف ممنوع', 'Stationnement interdit', 'ممنوع تخلي الطوموبيل واقفة مدة (stationnement)، ولكن مسموح تتوقف شوية باش يطلع ولا ينزل شي واحد.'),
    'no-stopping': ('prohibition', 'التوقف والوقوف ممنوعان', 'Arrêt et stationnement interdits', 'ممنوع تحبس الطوموبيل نهائيا فهاد الجهة ديال الطريق، حتى لشوية.'),
    # End of prohibition
    'end-all': ('end', 'نهاية جميع المنوعات', 'Fin de toutes les interdictions', 'كتلغي جميع المنوعات اللي كانت مفروضة على العربات وهي كتسير (السرعة، التجاوز...).'),
    'end-speed': ('end', 'نهاية تحديد السرعة (50)', 'Fin de limitation de vitesse', 'سالا التحديد ديال 50 كلم/س. رجع للسرعة القانونية ديال البلاصة اللي نتا فيها.'),
    'end-overtake': ('end', 'نهاية منع التجاوز', "Fin d'interdiction de dépasser", 'من هنا مسموح ليك ترجع تتجاوز، مع احترام قواعد التجاوز.'),
    # Obligation
    'go-straight': ('obligation', 'اتجاه إجباري إلى الأمام', 'Direction obligatoire tout droit', 'فملتقى الطرق الجاي خاصك تمشي نيشان، ممنوع تدور لليمين ولا لليسار.'),
    'go-right': ('obligation', 'اتجاه إجباري نحو اليمين', 'Direction obligatoire à droite', 'فملتقى الطرق الجاي خاصك تدور لليمين.'),
    'go-left': ('obligation', 'اتجاه إجباري نحو اليسار', 'Direction obligatoire à gauche', 'فملتقى الطرق الجاي خاصك تدور لليسار.'),
    'turn-right-before': ('obligation', 'إجباري تدور لليمين قبل العلامة', 'Obligation de tourner à droite avant le panneau', 'خاصك تدور لليمين قبل ما توصل للعلامة.'),
    'keep-right': ('obligation', 'المرور إجباري على اليمين', 'Contournement obligatoire par la droite', 'خاصك تدوز على اليمين ديال العائق ولا الرصيف اللي فالوسط.'),
    'keep-left': ('obligation', 'المرور إجباري على اليسار', 'Contournement obligatoire par la gauche', 'خاصك تدوز على اليسار ديال العائق.'),
    'roundabout': ('obligation', 'ملتقى دائري إجباري', 'Sens giratoire obligatoire', 'خاصك تدور مع المدار فالاتجاه اللي كيبينو السهام (عكس عقارب الساعة).'),
    'min-30': ('obligation', 'السرعة الدنيا 30 كلم/س', 'Vitesse minimale obligatoire', 'ما خاصكش تسوق بأقل من 30 كلم فالساعة، إلا إذا كانت الظروف كتفرض عليك.'),
    'bike': ('obligation', 'ممر إجباري للدراجات', 'Piste obligatoire pour cycles', 'هاد الممر خاص بالدراجات العادية، وأصحاب الدراجات ملزمين يستعملوه.'),
    # Indication
    'parking': ('indication', 'موقف السيارات', 'Parking', 'بلاصة مخصصة للوقوف ديال الطوموبيلات.'),
    'hospital': ('indication', 'مؤسسة طبية (مستشفى)', 'Établissement médical', 'قريب من مستشفى ولا مؤسسة طبية. سوق بهدوء وتفادى استعمال المنبه.'),
    'first-aid': ('indication', 'مركز الإسعاف', 'Poste de secours', 'كاين مركز ديال الإسعافات الأولية قريب.'),
    'one-way': ('indication', 'طريق ذات اتجاه واحد', 'Sens unique', 'الطريق كاملة كتمشي فهاد الاتجاه، ما كاينش اللي جاي من القدام.'),
    'dead-end': ('indication', 'طريق مسدودة', 'Impasse', 'هاد الطريق ما عندهاش مخرج من القدام.'),
    'crossing': ('indication', 'موقع ممر الراجلين', 'Passage pour piétons', 'كتبين البلاصة بالضبط ديال ممر الراجلين. الراجل اللي داخل للممر عندو الأسبقية.'),
    'bus-stop': ('indication', 'موقف الحافلات', "Arrêt d'autobus", 'بلاصة وقوف الطوبيس. ممنوع توقف فيها الطوموبيل ديالك.'),
    'taxi': ('indication', 'محطة الطاكسيات', 'Station de taxis', 'التوقف والوقوف فهاد البلاصة خاصين غير بالطاكسيات.'),
    'motorway': ('indication', 'بداية الطريق السيار', "Début d'autoroute", 'من هنا كتبدا الطريق السيار. السرعة القصوى فيها 120 كلم/س، والوقوف فيها ممنوع إلا فالبلايص المخصصة.'),
    'end-motorway': ('indication', 'نهاية الطريق السيار', "Fin d'autoroute", 'سالات الطريق السيار، رجع لقواعد الطريق العادية والسرعة ديالها.'),
}
# Signs that mean the same thing: never offered as wrong options for each other in a quiz.
FAMILY = {'stop': 'stop', 'stop-latin': 'stop'}


def code_of(file):
    name = file.rsplit('.svg', 1)[0]
    return name.replace('MA road sign ', 'MA ').replace('France road sign ', 'FR ')


def main():
    missing = [k for k in SIGNS if k not in MANIFEST or not (APP / f'assets/signs/{k}.svg').exists()]
    if missing:
        raise SystemExit(f'missing images: {missing}')
    signs = []
    for gid, *_ in GROUPS:
        for sid, (g, name, fr, desc) in SIGNS.items():
            if g != gid:
                continue
            m = MANIFEST[sid]
            s = {'id': sid, 'group': g, 'name': name, 'fr': fr, 'desc': desc, 'code': code_of(m['file']),
                 'img': f'assets/signs/{sid}.svg',
                 'credit': {'file': m['file'], 'author': m['artist'], 'license': m['license'], 'url': m['desc_url']}}
            if sid in FAMILY:
                s['family'] = FAMILY[sid]
            signs.append(s)
    data = {'groups': [dict(zip(('id', 'title', 'fr', 'rule'), g)) for g in GROUPS], 'signs': signs}
    js = ('// AUTO-GENERATED by tools/build-signs.py - do not edit by hand.\n'
          '// Official road-sign images: assets/signs/*.svg (Wikimedia Commons, see assets/signs/CREDITS.md).\n'
          'window.PERMIS_SIGNS = ' + json.dumps(data, ensure_ascii=False, indent=1) + ';\n'
          '// Each sign also gets `svg`: the <img> markup the screens render.\n'
          'window.PERMIS_SIGNS.signs.forEach((s) => { s.svg = `<img src="${s.img}" alt="" loading="lazy" draggable="false">`; });\n')
    (APP / 'data/signs.js').write_text(js, encoding='utf-8')

    lines = ['# Road sign images — sources & licenses', '',
             'All images come from Wikimedia Commons. Files under CC BY-SA must keep this attribution and any',
             'modified version must use the same license.', '',
             '| Image | Original file | Author | License |', '|---|---|---|---|']
    for s in signs:
        c = s['credit']
        lines.append(f"| `{s['id']}.svg` | [{c['file']}]({c['url']}) | {c['author'] or '—'} | {c['license']} |")
    (APP / 'assets/signs/CREDITS.md').write_text('\n'.join(lines) + '\n', encoding='utf-8')
    print(f'wrote {len(signs)} signs')


if __name__ == '__main__':
    main()
