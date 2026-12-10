// IPA Strong — رسالة ترحيبية تُحقن بأي تطبيق.
// تظهر مرة وحدة كل تشغيل، وتختفي نهائياً إذا المستخدم فعّل "عدم الظهور مرة أخرى".
// غيّر النصوص من هنا فقط. صورة القناة: tweaks/welcome/channel.jpg (تندمج وقت البناء).
#import <UIKit/UIKit.h>
#import "channel_jpg.h"   // يتولّد من channel.jpg بـ build.sh

static NSString *const kBrand        = @"IPA Strong";
static NSString *const kDevUser      = @"yk5y5";        // حساب المطور بالتلكرام (بدون @)
static NSString *const kChannelUser  = @"ipastrong";    // القناة (بدون @)
static NSString *const kTitle        = @"أهلاً وسهلاً بك 👋";
static NSString *const kMessage      = @"هذا التطبيق مقدّم لك من IPA Strong.\nانضم لقناتنا حتى يوصلك كل جديد من التطبيقات والتحديثات.";
static NSString *const kHideKey      = @"com.ipastrong.welcome.hide";
static NSTimeInterval const kDelay   = 1.2;
static NSTimeInterval const kAutoClose = 15.0;  // تختفي وحدها بعد هالمدة حتى لو محد ضغط

static UIWindow *gWindow;
static UIWindow *gPreviousKey;
static BOOL gShown;
static BOOL gClosing;   // يمنع الإغلاق المزدوج (ضغط + مؤقّت)

static UIColor *IPSColor(uint32_t hex, CGFloat a) {
    return [UIColor colorWithRed:((hex >> 16) & 0xFF) / 255.0 green:((hex >> 8) & 0xFF) / 255.0 blue:(hex & 0xFF) / 255.0 alpha:a];
}

// أرقام عربية للعدّاد التنازلي
static NSString *IPSArabicNum(NSInteger n) {
    static NSString *const d[10] = {@"٠",@"١",@"٢",@"٣",@"٤",@"٥",@"٦",@"٧",@"٨",@"٩"};
    if (n < 0) n = 0;
    NSString *s = [NSString stringWithFormat:@"%ld", (long)n];
    NSMutableString *o = [NSMutableString string];
    for (NSUInteger i = 0; i < s.length; i++) { unichar c = [s characterAtIndex:i]; [o appendString:d[c - '0']]; }
    return o;
}

static UIImage *IPSChannelImage(void) {
    static UIImage *img;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        img = [UIImage imageWithData:[NSData dataWithBytesNoCopy:(void *)channel_jpg length:channel_jpg_len freeWhenDone:NO]];
    });
    return img;
}

static void IPSOpenTelegram(NSString *user) {
    NSURL *tg = [NSURL URLWithString:[NSString stringWithFormat:@"tg://resolve?domain=%@", user]];
    NSURL *web = [NSURL URLWithString:[NSString stringWithFormat:@"https://t.me/%@", user]];
    UIApplication *app = UIApplication.sharedApplication;
    [app openURL:tg options:@{} completionHandler:^(BOOL ok) {
        if (!ok) [app openURL:web options:@{} completionHandler:nil];
    }];
}

// ------------------------------------------------------------ صف بستايل التلكرام

@interface IPSRow : UIControl
@property (nonatomic, copy) NSString *user;
@end

@implementation IPSRow
- (instancetype)initWithAvatar:(UIView *)avatar title:(NSString *)title subtitle:(NSString *)subtitle user:(NSString *)user {
    if (!(self = [super init])) return nil;
    self.user = user;
    self.backgroundColor = [UIColor colorWithWhite:1 alpha:0.06];
    self.layer.cornerRadius = 16;
    self.semanticContentAttribute = UISemanticContentAttributeForceRightToLeft;

    UILabel *t = [UILabel new];
    t.text = title;
    t.font = [UIFont systemFontOfSize:13 weight:UIFontWeightMedium];
    t.textColor = [UIColor colorWithWhite:1 alpha:0.55];
    t.textAlignment = NSTextAlignmentRight;
    UILabel *s = [UILabel new];
    s.text = subtitle;
    s.font = [UIFont systemFontOfSize:16 weight:UIFontWeightBold];
    s.textColor = UIColor.whiteColor;
    s.textAlignment = NSTextAlignmentRight;
    UIStackView *texts = [[UIStackView alloc] initWithArrangedSubviews:@[t, s]];
    texts.axis = UILayoutConstraintAxisVertical;
    texts.spacing = 2;

    UILabel *chev = [UILabel new];
    chev.text = @"‹";
    chev.font = [UIFont systemFontOfSize:26 weight:UIFontWeightRegular];
    chev.textColor = [UIColor colorWithWhite:1 alpha:0.35];
    [chev setContentHuggingPriority:UILayoutPriorityRequired forAxis:UILayoutConstraintAxisHorizontal];

    UIStackView *row = [[UIStackView alloc] initWithArrangedSubviews:@[avatar, texts, chev]];
    row.axis = UILayoutConstraintAxisHorizontal;
    row.alignment = UIStackViewAlignmentCenter;
    row.spacing = 12;
    row.semanticContentAttribute = UISemanticContentAttributeForceRightToLeft;
    row.userInteractionEnabled = NO;
    row.translatesAutoresizingMaskIntoConstraints = NO;
    [self addSubview:row];
    [NSLayoutConstraint activateConstraints:@[
        [row.leadingAnchor constraintEqualToAnchor:self.leadingAnchor constant:12],
        [row.trailingAnchor constraintEqualToAnchor:self.trailingAnchor constant:-14],
        [row.topAnchor constraintEqualToAnchor:self.topAnchor constant:10],
        [row.bottomAnchor constraintEqualToAnchor:self.bottomAnchor constant:-10],
    ]];
    [self addTarget:self action:@selector(tapped) forControlEvents:UIControlEventTouchUpInside];
    return self;
}
- (void)setHighlighted:(BOOL)highlighted {
    [super setHighlighted:highlighted];
    self.backgroundColor = [UIColor colorWithWhite:1 alpha:highlighted ? 0.12 : 0.06];
}
- (void)tapped { IPSOpenTelegram(self.user); }
@end

static UIView *IPSAvatar(UIImage *image, NSString *letter, CGFloat size) {
    UIView *v;
    if (image) {
        UIImageView *iv = [[UIImageView alloc] initWithImage:image];
        iv.contentMode = UIViewContentModeScaleAspectFill;
        v = iv;
    } else {
        UILabel *l = [UILabel new];
        l.text = letter;
        l.textAlignment = NSTextAlignmentCenter;
        l.font = [UIFont systemFontOfSize:size * 0.42 weight:UIFontWeightHeavy];
        l.textColor = UIColor.whiteColor;
        l.backgroundColor = IPSColor(0x8E5CFF, 1);
        v = l;
    }
    v.clipsToBounds = YES;
    v.layer.cornerRadius = size / 2;
    v.translatesAutoresizingMaskIntoConstraints = NO;
    [v.widthAnchor constraintEqualToConstant:size].active = YES;
    [v.heightAnchor constraintEqualToConstant:size].active = YES;
    return v;
}

// ------------------------------------------------------------ الشاشة

@interface IPSWelcomeController : UIViewController
@property (nonatomic, strong) UIView *card;
@property (nonatomic, strong) UIView *dim;
@property (nonatomic, strong) UISwitch *hideSwitch;
@property (nonatomic, strong) UIButton *closeButton;   // زر "متابعة" المقفّل
@property (nonatomic, strong) NSTimer *countdownTimer;  // عدّاد الإغلاق التلقائي
@property (nonatomic, assign) NSInteger remaining;      // الثواني المتبقية
@property (nonatomic, assign) BOOL joined;              // صار انضمام للقناة؟
@end

@implementation IPSWelcomeController

- (UILabel *)label:(NSString *)text size:(CGFloat)size weight:(UIFontWeight)weight alpha:(CGFloat)alpha {
    UILabel *l = [UILabel new];
    l.text = text;
    l.numberOfLines = 0;
    l.textAlignment = NSTextAlignmentCenter;
    l.font = [UIFont systemFontOfSize:size weight:weight];
    l.textColor = [UIColor colorWithWhite:1 alpha:alpha];
    return l;
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = UIColor.clearColor;

    // خلفية مغبّشة
    UIVisualEffectView *blur = [[UIVisualEffectView alloc] initWithEffect:[UIBlurEffect effectWithStyle:UIBlurEffectStyleDark]];
    blur.frame = self.view.bounds;
    blur.autoresizingMask = UIViewAutoresizingFlexibleWidth | UIViewAutoresizingFlexibleHeight;
    UIView *shade = [[UIView alloc] initWithFrame:self.view.bounds];
    shade.autoresizingMask = blur.autoresizingMask;
    shade.backgroundColor = [UIColor colorWithWhite:0 alpha:0.35];
    UIView *dim = [[UIView alloc] initWithFrame:self.view.bounds];
    dim.autoresizingMask = blur.autoresizingMask;
    [dim addSubview:blur];
    [dim addSubview:shade];
    [self.view addSubview:dim];
    self.dim = dim;

    // البطاقة
    UIView *card = [UIView new];
    card.translatesAutoresizingMaskIntoConstraints = NO;
    card.backgroundColor = IPSColor(0x12131A, 0.96);
    card.layer.cornerRadius = 28;
    card.layer.borderWidth = 1;
    card.layer.borderColor = [UIColor colorWithWhite:1 alpha:0.09].CGColor;
    card.layer.shadowColor = IPSColor(0x2AABEE, 1).CGColor;
    card.layer.shadowOpacity = 0.25;
    card.layer.shadowRadius = 40;
    card.layer.shadowOffset = CGSizeZero;
    card.semanticContentAttribute = UISemanticContentAttributeForceRightToLeft;
    [self.view addSubview:card];
    self.card = card;

    // صورة القناة بحلقة مضيئة
    UIImage *channel = IPSChannelImage();
    UIView *ring = [UIView new];
    ring.translatesAutoresizingMaskIntoConstraints = NO;
    ring.layer.cornerRadius = 50;
    ring.layer.borderWidth = 3;
    ring.layer.borderColor = IPSColor(0x2AABEE, 1).CGColor;
    ring.layer.shadowColor = IPSColor(0x2AABEE, 1).CGColor;
    ring.layer.shadowOpacity = 0.7;
    ring.layer.shadowRadius = 14;
    ring.layer.shadowOffset = CGSizeZero;
    UIView *photo = IPSAvatar(channel, @"IS", 88);
    [ring addSubview:photo];
    [NSLayoutConstraint activateConstraints:@[
        [ring.widthAnchor constraintEqualToConstant:100], [ring.heightAnchor constraintEqualToConstant:100],
        [photo.centerXAnchor constraintEqualToAnchor:ring.centerXAnchor], [photo.centerYAnchor constraintEqualToAnchor:ring.centerYAnchor],
    ]];
    UIView *ringHolder = [UIView new];
    [ringHolder addSubview:ring];
    [NSLayoutConstraint activateConstraints:@[
        [ring.centerXAnchor constraintEqualToAnchor:ringHolder.centerXAnchor],
        [ring.topAnchor constraintEqualToAnchor:ringHolder.topAnchor],
        [ring.bottomAnchor constraintEqualToAnchor:ringHolder.bottomAnchor],
    ]];

    UILabel *brand = [self label:kBrand size:15 weight:UIFontWeightHeavy alpha:1];
    brand.textColor = IPSColor(0x2AABEE, 1);
    UILabel *title = [self label:kTitle size:24 weight:UIFontWeightHeavy alpha:1];
    UILabel *message = [self label:kMessage size:14.5 weight:UIFontWeightRegular alpha:0.7];

    // صفوف المطور والقناة
    IPSRow *dev = [[IPSRow alloc] initWithAvatar:IPSAvatar(nil, @"Y", 44) title:@"👨‍💻 المطور"
                                         subtitle:[NSString stringWithFormat:@"⁦@%@⁩", kDevUser] user:kDevUser];
    IPSRow *chan = [[IPSRow alloc] initWithAvatar:IPSAvatar(channel, @"IS", 44) title:@"📢 القناة الرسمية"
                                          subtitle:[NSString stringWithFormat:@"⁦@%@⁩", kChannelUser] user:kChannelUser];
    UIStackView *rows = [[UIStackView alloc] initWithArrangedSubviews:@[dev, chan]];
    rows.axis = UILayoutConstraintAxisVertical;
    rows.spacing = 8;

    // زر الانضمام
    UIButton *join = [UIButton buttonWithType:UIButtonTypeSystem];
    [join setTitle:@"  انضم للقناة" forState:UIControlStateNormal];
    if (@available(iOS 13.0, *)) {
        UIImageSymbolConfiguration *cfg = [UIImageSymbolConfiguration configurationWithPointSize:16 weight:UIImageSymbolWeightBold];
        [join setImage:[UIImage systemImageNamed:@"paperplane.fill" withConfiguration:cfg] forState:UIControlStateNormal];
    }
    join.tintColor = UIColor.whiteColor;
    join.titleLabel.font = [UIFont systemFontOfSize:17 weight:UIFontWeightBold];
    join.backgroundColor = IPSColor(0x2AABEE, 1);
    join.layer.cornerRadius = 16;
    join.semanticContentAttribute = UISemanticContentAttributeForceRightToLeft;
    [join.heightAnchor constraintEqualToConstant:52].active = YES;
    [join addTarget:self action:@selector(joinTapped) forControlEvents:UIControlEventTouchUpInside];

    // عدم الظهور مرة أخرى
    UILabel *hideLabel = [self label:@"عدم الظهور مرة أخرى" size:14 weight:UIFontWeightMedium alpha:0.75];
    hideLabel.textAlignment = NSTextAlignmentRight;
    [hideLabel setContentHuggingPriority:UILayoutPriorityDefaultLow forAxis:UILayoutConstraintAxisHorizontal];
    hideLabel.userInteractionEnabled = YES;
    [hideLabel addGestureRecognizer:[[UITapGestureRecognizer alloc] initWithTarget:self action:@selector(toggleHide)]];
    UISwitch *sw = [UISwitch new];
    sw.onTintColor = IPSColor(0x2AABEE, 1);
    sw.transform = CGAffineTransformMakeScale(0.85, 0.85);
    self.hideSwitch = sw;
    UIStackView *hideRow = [[UIStackView alloc] initWithArrangedSubviews:@[hideLabel, sw]];
    hideRow.axis = UILayoutConstraintAxisHorizontal;
    hideRow.alignment = UIStackViewAlignmentCenter;
    hideRow.spacing = 8;
    hideRow.semanticContentAttribute = UISemanticContentAttributeForceRightToLeft;

    // متابعة — تبقى مقفّلة لين ينضمّ للقناة، وتعرض العدّاد التنازلي
    UIButton *close = [UIButton buttonWithType:UIButtonTypeSystem];
    [close setTitleColor:UIColor.whiteColor forState:UIControlStateNormal];
    close.titleLabel.font = [UIFont systemFontOfSize:16 weight:UIFontWeightSemibold];
    close.backgroundColor = [UIColor colorWithWhite:1 alpha:0.1];
    close.layer.cornerRadius = 16;
    [close.heightAnchor constraintEqualToConstant:48].active = YES;
    [close addTarget:self action:@selector(closeTapped) forControlEvents:UIControlEventTouchUpInside];
    close.enabled = NO;          // مقفّل بالبداية (إجباري ينضم أول)
    close.alpha = 0.55;
    self.closeButton = close;
    self.remaining = (NSInteger)kAutoClose;
    [self refreshClose];

    UIStackView *stack = [[UIStackView alloc] initWithArrangedSubviews:@[ringHolder, brand, title, message, rows, join, hideRow, close]];
    stack.axis = UILayoutConstraintAxisVertical;
    stack.spacing = 14;
    stack.translatesAutoresizingMaskIntoConstraints = NO;
    stack.semanticContentAttribute = UISemanticContentAttributeForceRightToLeft;
    [stack setCustomSpacing:16 afterView:ringHolder];
    [stack setCustomSpacing:4 afterView:brand];
    [stack setCustomSpacing:8 afterView:title];
    [stack setCustomSpacing:18 afterView:message];
    [stack setCustomSpacing:16 afterView:rows];
    [stack setCustomSpacing:6 afterView:join];
    [stack setCustomSpacing:6 afterView:hideRow];

    // سكرول داخل البطاقة: بالوضع الأفقي (وضع الألعاب) المحتوى يصير أطول من الشاشة،
    // فيسكرول بدل ما يتقصّ وتختفي الأزرار.
    UIScrollView *scroll = [UIScrollView new];
    scroll.translatesAutoresizingMaskIntoConstraints = NO;
    scroll.showsVerticalScrollIndicator = YES;
    scroll.alwaysBounceVertical = NO;
    scroll.keyboardDismissMode = UIScrollViewKeyboardDismissModeNone;
    if (@available(iOS 11.0, *)) scroll.contentInsetAdjustmentBehavior = UIScrollViewContentInsetAdjustmentNever;
    [card addSubview:scroll];
    [scroll addSubview:stack];

    UILayoutGuide *safe = self.view.safeAreaLayoutGuide;
    NSLayoutConstraint *sides = [card.leadingAnchor constraintEqualToAnchor:safe.leadingAnchor constant:20];
    sides.priority = UILayoutPriorityDefaultHigh;
    // لا تتجاوز البطاقة ارتفاع الشاشة الآمن — والباقي يسكرول.
    NSLayoutConstraint *maxH = [card.heightAnchor constraintLessThanOrEqualToAnchor:safe.heightAnchor constant:-24];
    maxH.priority = UILayoutPriorityRequired;
    // البطاقة تاخذ ارتفاع المحتوى (لأن السكرول ما يعطي ارتفاع تلقائي)، وتنحبس بالسقف أعلاه.
    NSLayoutConstraint *hugH = [card.heightAnchor constraintEqualToAnchor:stack.heightAnchor constant:26 + 18];
    hugH.priority = 999;
    [NSLayoutConstraint activateConstraints:@[
        hugH,
        [card.centerXAnchor constraintEqualToAnchor:safe.centerXAnchor],
        [card.centerYAnchor constraintEqualToAnchor:safe.centerYAnchor],
        [card.leadingAnchor constraintGreaterThanOrEqualToAnchor:safe.leadingAnchor constant:20],
        [card.topAnchor constraintGreaterThanOrEqualToAnchor:safe.topAnchor constant:12],
        [card.widthAnchor constraintLessThanOrEqualToConstant:390],
        sides, maxH,
        // السكرول يملأ البطاقة
        [scroll.topAnchor constraintEqualToAnchor:card.topAnchor],
        [scroll.bottomAnchor constraintEqualToAnchor:card.bottomAnchor],
        [scroll.leadingAnchor constraintEqualToAnchor:card.leadingAnchor],
        [scroll.trailingAnchor constraintEqualToAnchor:card.trailingAnchor],
        // المحتوى داخل السكرول
        [stack.topAnchor constraintEqualToAnchor:scroll.contentLayoutGuide.topAnchor constant:26],
        [stack.bottomAnchor constraintEqualToAnchor:scroll.contentLayoutGuide.bottomAnchor constant:-18],
        [stack.leadingAnchor constraintEqualToAnchor:scroll.contentLayoutGuide.leadingAnchor constant:18],
        [stack.trailingAnchor constraintEqualToAnchor:scroll.contentLayoutGuide.trailingAnchor constant:-18],
        [stack.widthAnchor constraintEqualToAnchor:scroll.frameLayoutGuide.widthAnchor constant:-36],
    ]];

    dim.alpha = 0;
    card.alpha = 0;
    card.transform = CGAffineTransformConcat(CGAffineTransformMakeScale(0.92, 0.92), CGAffineTransformMakeTranslation(0, 30));
}

- (void)viewDidAppear:(BOOL)animated {
    [super viewDidAppear:animated];
    [UIView animateWithDuration:0.25 animations:^{ self.dim.alpha = 1; }];
    [UIView animateWithDuration:0.45 delay:0.05 usingSpringWithDamping:0.78 initialSpringVelocity:0.3 options:0 animations:^{
        self.card.alpha = 1;
        self.card.transform = CGAffineTransformIdentity;
    } completion:nil];

    // عدّاد تنازلي ظاهر: يبيّن كم باقي لين يغلق الدايلب وحده، وحتى لو الأزرار
    // ما تستجيب بلعبة معيّنة ما يبقى المستخدم عالق.
    [self.countdownTimer invalidate];
    __weak typeof(self) weakSelf = self;
    self.countdownTimer = [NSTimer scheduledTimerWithTimeInterval:1.0 repeats:YES block:^(NSTimer *t) {
        typeof(self) s = weakSelf;
        if (!s) { [t invalidate]; return; }
        if (s.joined) { [t invalidate]; return; }   // انضمّ → وقف العدّاد، يكمل بنفسه
        s.remaining--;
        if (s.remaining <= 0) {
            [t invalidate];
            if (gWindow && !gClosing) [s closeTapped];
        } else {
            [s refreshClose];
        }
    }];
}

// يحدّث زر "متابعة": مقفّل مع العدّاد قبل الانضمام، ومفتوح أخضر بعده.
- (void)refreshClose {
    if (self.joined) {
        self.closeButton.enabled = YES;
        self.closeButton.alpha = 1;
        self.closeButton.backgroundColor = IPSColor(0x2AABEE, 1);
        [self.closeButton setTitle:@"متابعة للتطبيق ✓" forState:UIControlStateNormal];
    } else {
        self.closeButton.enabled = NO;
        self.closeButton.alpha = 0.55;
        self.closeButton.backgroundColor = [UIColor colorWithWhite:1 alpha:0.1];
        [self.closeButton setTitle:[NSString stringWithFormat:@"🔒 انضم للقناة أو انتظر %@", IPSArabicNum(self.remaining)]
                          forState:UIControlStateNormal];
    }
}

- (UIStatusBarStyle)preferredStatusBarStyle { return UIStatusBarStyleLightContent; }

- (void)toggleHide { [self.hideSwitch setOn:!self.hideSwitch.isOn animated:YES]; }

- (void)joinTapped {
    self.joined = YES;                 // انضمّ → يفتح زر المتابعة
    [self.countdownTimer invalidate];  // وقف الإغلاق التلقائي، يكمّل بنفسه
    self.countdownTimer = nil;
    [self refreshClose];
    IPSOpenTelegram(kChannelUser);
}

- (void)closeTapped {
    if (gClosing) return;
    gClosing = YES;
    [self.countdownTimer invalidate];
    self.countdownTimer = nil;
    if (self.hideSwitch.isOn) {
        [NSUserDefaults.standardUserDefaults setBool:YES forKey:kHideKey];
        [NSUserDefaults.standardUserDefaults synchronize];
    }
    [UIView animateWithDuration:0.22 animations:^{
        self.dim.alpha = 0;
        self.card.alpha = 0;
        self.card.transform = CGAffineTransformMakeScale(0.94, 0.94);
    } completion:^(BOOL finished) {
        gWindow.hidden = YES;
        gWindow.rootViewController = nil;
        gWindow = nil;
        if (gPreviousKey && !gPreviousKey.hidden) [gPreviousKey makeKeyWindow];
        gPreviousKey = nil;
    }];
}
@end

// ------------------------------------------------------------ الإظهار

static UIWindowScene *IPSActiveScene(void) API_AVAILABLE(ios(13.0)) {
    UIWindowScene *fallback = nil;
    for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
        if (![scene isKindOfClass:UIWindowScene.class]) continue;
        if (scene.activationState == UISceneActivationStateForegroundActive) return (UIWindowScene *)scene;
        if (!fallback) fallback = (UIWindowScene *)scene;
    }
    return fallback;
}

static void IPSShowWelcome(void) {
    if (gShown || gWindow) return;
    if ([NSUserDefaults.standardUserDefaults boolForKey:kHideKey]) { gShown = YES; return; }
    gClosing = NO;

    UIWindow *window = nil;
    if (@available(iOS 13.0, *)) {
        UIWindowScene *scene = IPSActiveScene();
        if (scene) {
            window = [[UIWindow alloc] initWithWindowScene:scene];
            for (UIWindow *w in scene.windows) if (w.isKeyWindow) { gPreviousKey = w; break; }
        }
    }
    if (!window) {
        window = [[UIWindow alloc] initWithFrame:UIScreen.mainScreen.bounds];
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wdeprecated-declarations"
        gPreviousKey = UIApplication.sharedApplication.keyWindow;
#pragma clang diagnostic pop
    }
    if (!window) return;
    gShown = YES;
    window.windowLevel = UIWindowLevelAlert + 100;
    window.backgroundColor = UIColor.clearColor;
    window.rootViewController = [IPSWelcomeController new];
    gWindow = window;
    [window makeKeyAndVisible];
}

__attribute__((constructor))
static void IPSWelcomeInit(void) {
    // داخل التطبيق نفسه فقط، مو بالإضافات (widgets/share...)
    if (![NSBundle.mainBundle.bundlePath hasSuffix:@".app"]) return;
    [NSNotificationCenter.defaultCenter addObserverForName:UIApplicationDidBecomeActiveNotification object:nil
                                                     queue:NSOperationQueue.mainQueue usingBlock:^(NSNotification *note) {
        if (gShown) return;
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(kDelay * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
            if (UIApplication.sharedApplication.applicationState == UIApplicationStateActive) IPSShowWelcome();
        });
    }];
}
