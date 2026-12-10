// IPAStrongCredits — حماية حقوق IPA Strong، تُحقن داخل اللعبة (FH2 وغيرها).
//
// يغطّي:
//   1) شاشة ترحيب/حقوق عند الفتح: تنتظر نافذة اللعبة تشتغل ثم تظهر.
//   2) علامة IPASTRONG صغيرة بالزاوية أثناء اللعب، ترجع تلقائياً إذا انشالت أو انخفت.
//   3) الحقوق تبين بشاشة المعلومات (العلامة قابلة للنقر تفتح بطاقة الحقوق).
//   6) الاسم يُعاد بناؤه من بايتات مُعمّاة (نسختان + بصمة)، فإذا أحد عدّل الاسم
//      بمحرّر hex أو بدّل مفتاح الحقوق بـ Info.plist، اللعبة ترجع تعرض حقوقك الأصلية
//      بدل ما ينمسح اسمك.
//
// الحماية ضد الحذف (5) تُطبّق وقت الحقن: يُحقن غير-weak، فإذا انشالت المكتبة ما يفتح.
// تضمين الاسم داخل الملف التنفيذي (4) يتم وقت الحقن عبر مسار التحميل + Info.plist + CREDITS.
#import <UIKit/UIKit.h>
#import <CommonCrypto/CommonDigest.h>
#import <objc/runtime.h>
#import "credits_data.h"

static void objc_setAssociatedUser(id o, NSString *u);
static NSString *objc_getAssociatedUser(id o);

// ------------------------------------------------------------ فك التعمية + التحقق

static NSData *IPSXor(const unsigned char *data, unsigned int len, const unsigned char *key) {
    NSMutableData *out = [NSMutableData dataWithLength:len];
    unsigned char *o = out.mutableBytes;
    for (unsigned int i = 0; i < len; i++) o[i] = data[i] ^ key[i % 16];
    return out;
}

static BOOL IPSMatch(NSData *plain, const unsigned char *sha) {
    unsigned char got[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(plain.bytes, (CC_LONG)plain.length, got);
    return memcmp(got, sha, CC_SHA256_DIGEST_LENGTH) == 0;
}

// يرجّع النص الأصلي: يجرّب النسخة A، وإذا بصمتها ما طابقت (عبث) يرجع للنسخة B.
// إذا النسختان معبوثتان نرجّع أفضل محاولة (A) — ما نرجّع فاضي أبداً.
static NSString *IPSReveal(const unsigned char *a, const unsigned char *b, unsigned int len, const unsigned char *sha) {
    NSData *pa = IPSXor(a, len, IPS_KEY_A);
    if (IPSMatch(pa, sha)) return [[NSString alloc] initWithData:pa encoding:NSUTF8StringEncoding];
    if (b) {
        NSData *pb = IPSXor(b, len, IPS_KEY_B);
        if (IPSMatch(pb, sha)) return [[NSString alloc] initWithData:pb encoding:NSUTF8StringEncoding];
    }
    // ما نرجّع أبداً نص صريح مكتوب بالكود (عشان ما ينلقى بـ strings): نفك A كأفضل محاولة.
    NSString *s = [[NSString alloc] initWithData:pa encoding:NSUTF8StringEncoding];
    return s ?: @"";
}

static NSString *IPSBrand(void)   { return IPSReveal(IPS_BRAND_A, IPS_BRAND_B, IPS_BRAND_LEN, IPS_BRAND_SHA); }
static NSString *IPSDev(void)     { return IPSReveal(IPS_DEV_A,   IPS_DEV_B,   IPS_DEV_LEN,   IPS_DEV_SHA); }
static NSString *IPSChan(void)    { return IPSReveal(IPS_CHAN_A,  IPS_CHAN_B,  IPS_CHAN_LEN,  IPS_CHAN_SHA); }
static NSString *IPSCopy(void)    { return IPSReveal(IPS_COPY_A,  NULL,        IPS_COPY_LEN,  IPS_COPY_SHA); }
static NSString *IPSRightsAR(void){ return IPSReveal(IPS_RIGHTS_AR_A, NULL, IPS_RIGHTS_AR_LEN, IPS_RIGHTS_AR_SHA); }
static NSString *IPSTagline(void) { return IPSReveal(IPS_TAGLINE_A, NULL, IPS_TAGLINE_LEN, IPS_TAGLINE_SHA); }

static UIColor *IPSColor(uint32_t hex, CGFloat a) {
    return [UIColor colorWithRed:((hex >> 16) & 0xFF) / 255.0 green:((hex >> 8) & 0xFF) / 255.0
                            blue:(hex & 0xFF) / 255.0 alpha:a];
}

static void IPSOpenTelegram(NSString *user) {
    NSURL *tg  = [NSURL URLWithString:[NSString stringWithFormat:@"tg://resolve?domain=%@", user]];
    NSURL *web = [NSURL URLWithString:[NSString stringWithFormat:@"https://t.me/%@", user]];
    UIApplication *app = UIApplication.sharedApplication;
    [app openURL:tg options:@{} completionHandler:^(BOOL ok) {
        if (!ok) [app openURL:web options:@{} completionHandler:nil];
    }];
}

// ------------------------------------------------------------ بطاقة الحقوق (الشاشة)

static BOOL gCardUp;

@interface IPSCreditsController : UIViewController
@property (nonatomic, strong) UIView *card;
@property (nonatomic, strong) UIView *dim;
@end

@implementation IPSCreditsController

- (UILabel *)lbl:(NSString *)t size:(CGFloat)s weight:(UIFontWeight)w alpha:(CGFloat)a {
    UILabel *l = [UILabel new];
    l.text = t; l.numberOfLines = 0; l.textAlignment = NSTextAlignmentCenter;
    l.font = [UIFont systemFontOfSize:s weight:w];
    l.textColor = [UIColor colorWithWhite:1 alpha:a];
    return l;
}

- (UIControl *)row:(NSString *)title value:(NSString *)value user:(NSString *)user {
    UIControl *c = [UIControl new];
    c.backgroundColor = [UIColor colorWithWhite:1 alpha:0.06];
    c.layer.cornerRadius = 14;
    c.semanticContentAttribute = UISemanticContentAttributeForceRightToLeft;
    UILabel *t = [self lbl:title size:13 weight:UIFontWeightMedium alpha:0.55]; t.textAlignment = NSTextAlignmentRight;
    UILabel *v = [self lbl:value size:16 weight:UIFontWeightBold alpha:1];     v.textAlignment = NSTextAlignmentRight;
    UIStackView *texts = [[UIStackView alloc] initWithArrangedSubviews:@[t, v]];
    texts.axis = UILayoutConstraintAxisVertical; texts.spacing = 2;
    texts.translatesAutoresizingMaskIntoConstraints = NO;
    texts.userInteractionEnabled = NO;
    [c addSubview:texts];
    [NSLayoutConstraint activateConstraints:@[
        [texts.trailingAnchor constraintEqualToAnchor:c.trailingAnchor constant:-14],
        [texts.leadingAnchor constraintGreaterThanOrEqualToAnchor:c.leadingAnchor constant:14],
        [texts.topAnchor constraintEqualToAnchor:c.topAnchor constant:10],
        [texts.bottomAnchor constraintEqualToAnchor:c.bottomAnchor constant:-10],
    ]];
    if (user) { objc_setAssociatedUser(c, user); [c addTarget:self action:@selector(rowTap:) forControlEvents:UIControlEventTouchUpInside]; }
    return c;
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = UIColor.clearColor;

    UIVisualEffectView *blur = [[UIVisualEffectView alloc] initWithEffect:[UIBlurEffect effectWithStyle:UIBlurEffectStyleDark]];
    blur.frame = self.view.bounds; blur.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    UIView *shade = [[UIView alloc] initWithFrame:self.view.bounds];
    shade.autoresizingMask = blur.autoresizingMask; shade.backgroundColor = [UIColor colorWithWhite:0 alpha:0.4];
    UIView *dim = [[UIView alloc] initWithFrame:self.view.bounds];
    dim.autoresizingMask = blur.autoresizingMask;
    [dim addSubview:blur]; [dim addSubview:shade]; [self.view addSubview:dim]; self.dim = dim;
    [dim addGestureRecognizer:[[UITapGestureRecognizer alloc] initWithTarget:self action:@selector(close)]];

    UIView *card = [UIView new];
    card.translatesAutoresizingMaskIntoConstraints = NO;
    card.backgroundColor = IPSColor(0x12131A, 0.97);
    card.layer.cornerRadius = 28; card.layer.borderWidth = 1;
    card.layer.borderColor = [UIColor colorWithWhite:1 alpha:0.09].CGColor;
    card.layer.shadowColor = IPSColor(0x2AABEE, 1).CGColor; card.layer.shadowOpacity = 0.25;
    card.layer.shadowRadius = 40; card.layer.shadowOffset = CGSizeZero;
    card.semanticContentAttribute = UISemanticContentAttributeForceRightToLeft;
    [self.view addSubview:card]; self.card = card;

    NSString *brand = IPSBrand(), *dev = IPSDev(), *chan = IPSChan();

    UIView *badge = [UIView new];
    badge.backgroundColor = IPSColor(0x2AABEE, 1);
    badge.layer.cornerRadius = 22; badge.translatesAutoresizingMaskIntoConstraints = NO;
    [badge.widthAnchor constraintEqualToConstant:88].active = YES;
    [badge.heightAnchor constraintEqualToConstant:44].active = YES;
    UILabel *bl = [self lbl:@"IS" size:22 weight:UIFontWeightHeavy alpha:1];
    bl.translatesAutoresizingMaskIntoConstraints = NO; [badge addSubview:bl];
    [bl.centerXAnchor constraintEqualToAnchor:badge.centerXAnchor].active = YES;
    [bl.centerYAnchor constraintEqualToAnchor:badge.centerYAnchor].active = YES;
    UIView *badgeHolder = [UIView new]; [badgeHolder addSubview:badge];
    [NSLayoutConstraint activateConstraints:@[
        [badge.centerXAnchor constraintEqualToAnchor:badgeHolder.centerXAnchor],
        [badge.topAnchor constraintEqualToAnchor:badgeHolder.topAnchor],
        [badge.bottomAnchor constraintEqualToAnchor:badgeHolder.bottomAnchor],
    ]];

    UILabel *brandL = [self lbl:brand size:22 weight:UIFontWeightHeavy alpha:1]; brandL.textColor = IPSColor(0x2AABEE, 1);
    UILabel *tag    = [self lbl:IPSTagline() size:14.5 weight:UIFontWeightRegular alpha:0.72];
    UILabel *rights = [self lbl:IPSRightsAR() size:13 weight:UIFontWeightSemibold alpha:0.9];

    UIControl *devRow  = [self row:@"\U0001F468‍\U0001F4BB المطوّر"
                            value:[NSString stringWithFormat:@"⁦@%@⁩", dev] user:dev];
    UIControl *chanRow = [self row:@"\U0001F4E2 القناة الرسمية"
                            value:[NSString stringWithFormat:@"⁦@%@⁩", chan] user:chan];
    UIStackView *rows = [[UIStackView alloc] initWithArrangedSubviews:@[devRow, chanRow]];
    rows.axis = UILayoutConstraintAxisVertical; rows.spacing = 8;

    UIButton *join = [UIButton buttonWithType:UIButtonTypeSystem];
    [join setTitle:@"  انضم للقناة" forState:UIControlStateNormal];
    if (@available(iOS 13.0, *)) {
        UIImageSymbolConfiguration *cfg = [UIImageSymbolConfiguration configurationWithPointSize:16 weight:UIImageSymbolWeightBold];
        [join setImage:[UIImage systemImageNamed:@"paperplane.fill" withConfiguration:cfg] forState:UIControlStateNormal];
    }
    join.tintColor = UIColor.whiteColor;
    join.titleLabel.font = [UIFont systemFontOfSize:17 weight:UIFontWeightBold];
    join.backgroundColor = IPSColor(0x2AABEE, 1); join.layer.cornerRadius = 16;
    join.semanticContentAttribute = UISemanticContentAttributeForceRightToLeft;
    [join.heightAnchor constraintEqualToConstant:52].active = YES;
    [join addTarget:self action:@selector(joinTap) forControlEvents:UIControlEventTouchUpInside];

    UILabel *copy = [self lbl:IPSCopy() size:11 weight:UIFontWeightMedium alpha:0.4];

    UIButton *close = [UIButton buttonWithType:UIButtonTypeSystem];
    [close setTitle:@"متابعة" forState:UIControlStateNormal];
    [close setTitleColor:UIColor.whiteColor forState:UIControlStateNormal];
    close.titleLabel.font = [UIFont systemFontOfSize:16 weight:UIFontWeightSemibold];
    close.backgroundColor = [UIColor colorWithWhite:1 alpha:0.1]; close.layer.cornerRadius = 16;
    [close.heightAnchor constraintEqualToConstant:48].active = YES;
    [close addTarget:self action:@selector(close) forControlEvents:UIControlEventTouchUpInside];

    UIStackView *stack = [[UIStackView alloc] initWithArrangedSubviews:@[badgeHolder, brandL, tag, rights, rows, join, copy, close]];
    stack.axis = UILayoutConstraintAxisVertical; stack.spacing = 14;
    stack.translatesAutoresizingMaskIntoConstraints = NO;
    stack.semanticContentAttribute = UISemanticContentAttributeForceRightToLeft;
    [stack setCustomSpacing:14 afterView:badgeHolder];
    [stack setCustomSpacing:4 afterView:brandL];
    [stack setCustomSpacing:10 afterView:tag];
    [stack setCustomSpacing:18 afterView:rights];
    [stack setCustomSpacing:16 afterView:rows];
    [stack setCustomSpacing:10 afterView:join];
    [card addSubview:stack];

    UILayoutGuide *safe = self.view.safeAreaLayoutGuide;
    NSLayoutConstraint *sides = [card.leadingAnchor constraintEqualToAnchor:safe.leadingAnchor constant:20];
    sides.priority = UILayoutPriorityDefaultHigh;
    [NSLayoutConstraint activateConstraints:@[
        [card.centerXAnchor constraintEqualToAnchor:safe.centerXAnchor],
        [card.centerYAnchor constraintEqualToAnchor:safe.centerYAnchor],
        [card.leadingAnchor constraintGreaterThanOrEqualToAnchor:safe.leadingAnchor constant:20],
        [card.topAnchor constraintGreaterThanOrEqualToAnchor:safe.topAnchor constant:12],
        [card.widthAnchor constraintLessThanOrEqualToConstant:400],
        sides,
        [stack.topAnchor constraintEqualToAnchor:card.topAnchor constant:26],
        [stack.bottomAnchor constraintEqualToAnchor:card.bottomAnchor constant:-18],
        [stack.leadingAnchor constraintEqualToAnchor:card.leadingAnchor constant:18],
        [stack.trailingAnchor constraintEqualToAnchor:card.trailingAnchor constant:-18],
    ]];

    dim.alpha = 0; card.alpha = 0;
    card.transform = CGAffineTransformConcat(CGAffineTransformMakeScale(0.92, 0.92), CGAffineTransformMakeTranslation(0, 30));
}

- (void)viewDidAppear:(BOOL)animated {
    [super viewDidAppear:animated];
    [UIView animateWithDuration:0.25 animations:^{ self.dim.alpha = 1; }];
    [UIView animateWithDuration:0.45 delay:0.05 usingSpringWithDamping:0.8 initialSpringVelocity:0.3 options:0 animations:^{
        self.card.alpha = 1; self.card.transform = CGAffineTransformIdentity;
    } completion:nil];
}

- (UIStatusBarStyle)preferredStatusBarStyle { return UIStatusBarStyleLightContent; }
- (void)rowTap:(UIControl *)c { IPSOpenTelegram(objc_getAssociatedUser(c)); }
- (void)joinTap { IPSOpenTelegram(IPSChan()); }

- (void)close {
    [UIView animateWithDuration:0.22 animations:^{
        self.dim.alpha = 0; self.card.alpha = 0;
        self.card.transform = CGAffineTransformMakeScale(0.94, 0.94);
    } completion:^(BOOL f) {
        gCardUp = NO;
        [self dismissViewControllerAnimated:NO completion:nil];
    }];
}
@end

// ربط مستخدم التلكرام بالصف (بدون تعريف خاصية)
static const void *kUserKey = &kUserKey;
static void objc_setAssociatedUser(id o, NSString *u) { objc_setAssociatedObject(o, kUserKey, u, OBJC_ASSOCIATION_COPY_NONATOMIC); }
static NSString *objc_getAssociatedUser(id o) { return objc_getAssociatedObject(o, kUserKey); }

// ------------------------------------------------------------ الإظهار + مشهد نشط

static UIWindowScene *IPSActiveScene(void) API_AVAILABLE(ios(13.0)) {
    UIWindowScene *fallback = nil;
    for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
        if (![scene isKindOfClass:UIWindowScene.class]) continue;
        if (scene.activationState == UISceneActivationStateForegroundActive) return (UIWindowScene *)scene;
        if (!fallback) fallback = (UIWindowScene *)scene;
    }
    return fallback;
}

static UIWindow *gMarkWindow;   // (مُعرّف لاحقاً أيضاً) نحتاجه قبل IPSShowCard

// نلقى الـ view controller الأعلى بنافذة اللعبة المفتاحية (اللي لمساتها تشتغل).
static UIViewController *IPSTopVC(void) {
    UIWindow *key = nil;
    if (@available(iOS 13.0, *)) {
        UIWindowScene *scene = IPSActiveScene();
        for (UIWindow *w in scene.windows) if (w.isKeyWindow) { key = w; break; }
        if (!key) key = scene.windows.firstObject;
    }
    UIViewController *vc = key.rootViewController;
    while (vc.presentedViewController && !vc.presentedViewController.isBeingDismissed)
        vc = vc.presentedViewController;
    return vc;
}

static void IPSShowCard(void) {
    if (gCardUp) return;
    UIViewController *top = IPSTopVC();
    if (!top) return;
    gCardUp = YES;
    gMarkWindow.hidden = YES;   // لا تطفو العلامة فوق البطاقة
    // تُعرض داخل نافذة اللعبة نفسها (over-full-screen) حتى توصلها اللمسات مثل اللعبة بالضبط.
    IPSCreditsController *card = [IPSCreditsController new];
    card.modalPresentationStyle = UIModalPresentationOverFullScreen;
    card.modalTransitionStyle = UIModalTransitionStyleCrossDissolve;
    [top presentViewController:card animated:NO completion:nil];
}

// ------------------------------------------------------------ علامة الزاوية (2) ترجع إذا انشالت

static UIWindow *gMarkWindow;
static NSTimer   *gMarkTimer;
static BOOL       gSplashShown;

// view تمرير: اللمس على الفراغ يعدّي للعبة، بس الحبّة تلتقطه.
@interface IPSPassView : UIView
@end
@implementation IPSPassView
- (UIView *)hitTest:(CGPoint)point withEvent:(UIEvent *)event {
    UIView *v = [super hitTest:point withEvent:event];
    return (v == self) ? nil : v;   // فراغ النافذة = nil → اللمسة تنزل للعبة
}
@end

static UIWindow *IPSBuildMark(UIWindowScene *scene) API_AVAILABLE(ios(13.0)) {
    UIWindow *w = scene ? [[UIWindow alloc] initWithWindowScene:scene]
                        : [[UIWindow alloc] initWithFrame:UIScreen.mainScreen.bounds];
    w.windowLevel = UIWindowLevelStatusBar + 1000;   // فوق نافذة اللعبة
    w.backgroundColor = UIColor.clearColor;
    w.userInteractionEnabled = YES;

    UIViewController *vc = [UIViewController new];
    IPSPassView *root = [IPSPassView new];
    root.backgroundColor = UIColor.clearColor;
    vc.view = root;   // الجذر تمرير: ما يبلع لمسات اللعب
    w.rootViewController = vc;

    UIControl *pill = [UIControl new];
    pill.translatesAutoresizingMaskIntoConstraints = NO;
    pill.backgroundColor = [UIColor colorWithWhite:0 alpha:0.42];
    pill.layer.cornerRadius = 11;
    pill.layer.borderWidth = 1; pill.layer.borderColor = IPSColor(0x2AABEE, 0.9).CGColor;
    UILabel *txt = [UILabel new];
    txt.text = [IPSBrand() uppercaseString];
    txt.font = [UIFont systemFontOfSize:10 weight:UIFontWeightHeavy];
    txt.textColor = [UIColor colorWithWhite:1 alpha:0.92];
    txt.translatesAutoresizingMaskIntoConstraints = NO; txt.userInteractionEnabled = NO;
    [pill addSubview:txt];
    [NSLayoutConstraint activateConstraints:@[
        [txt.leadingAnchor constraintEqualToAnchor:pill.leadingAnchor constant:9],
        [txt.trailingAnchor constraintEqualToAnchor:pill.trailingAnchor constant:-9],
        [txt.topAnchor constraintEqualToAnchor:pill.topAnchor constant:4],
        [txt.bottomAnchor constraintEqualToAnchor:pill.bottomAnchor constant:-4],
    ]];
    [pill addTarget:nil action:@selector(ipsMarkTap) forControlEvents:UIControlEventTouchUpInside];
    [vc.view addSubview:pill];
    UILayoutGuide *safe = vc.view.safeAreaLayoutGuide;
    [NSLayoutConstraint activateConstraints:@[
        [pill.topAnchor constraintEqualToAnchor:safe.topAnchor constant:6],
        [pill.trailingAnchor constraintEqualToAnchor:safe.trailingAnchor constant:-10],
    ]];
    pill.alpha = 0;
    [UIView animateWithDuration:0.4 animations:^{ pill.alpha = 1; }];
    return w;
}

// استجابة نقر العلامة (category على UIResponder حتى يلقى selector)
@interface UIResponder (IPSMark)
- (void)ipsMarkTap;
@end
@implementation UIResponder (IPSMark)
- (void)ipsMarkTap { IPSShowCard(); }
@end

static void IPSEnsureMark(void) {
    if (gCardUp) return;                      // البطاقة مفتوحة، لا تطلّع العلامة فوقها
    if (gMarkWindow) {                         // موجودة: أعد إظهارها وتثبيت مستواها
        gMarkWindow.hidden = NO;
        gMarkWindow.windowLevel = UIWindowLevelStatusBar + 1000;
        gMarkWindow.alpha = 1;
        return;
    }
    if (@available(iOS 13.0, *)) {             // أول مرة: ابنِها
        gMarkWindow = IPSBuildMark(IPSActiveScene());
        gMarkWindow.hidden = NO;
    }
}

// ------------------------------------------------------------ التشغيل

static void IPSStart(void) {
    if (gSplashShown) return;
    gSplashShown = YES;
    // (1) شاشة الحقوق بعد ما تشتغل نافذة اللعبة
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.4 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        if (UIApplication.sharedApplication.applicationState == UIApplicationStateActive) IPSShowCard();
    });
    // (2) علامة الزاوية + مؤقّت يرجّعها
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(2.6 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
        IPSEnsureMark();
        gMarkTimer = [NSTimer scheduledTimerWithTimeInterval:2.0 repeats:YES block:^(NSTimer *t) {
            IPSEnsureMark();
        }];
    });
}

__attribute__((constructor))
static void IPSCreditsInit(void) {
    if (![NSBundle.mainBundle.bundlePath hasSuffix:@".app"]) return;  // التطبيق نفسه فقط
    [NSNotificationCenter.defaultCenter addObserverForName:UIApplicationDidBecomeActiveNotification object:nil
                                                     queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *n) {
        IPSStart();
    }];
}
