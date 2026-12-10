// IPA Strong — سبلاش حقوق يُحقن بأي IPA. يطلع لحظة فتح التطبيق ثم يختفي وحده.
// بدون أزرار وبدون لمس (آمن للألعاب). يقرأ الهوية من Info.plist > IPAStrongCredits
// إذا موجودة (تندمج مع أداة الحقوق fh2_credits.py)، وإلا يستعمل الثوابت.
#import <UIKit/UIKit.h>

static NSString *const kBrandDefault   = @"IPA Strong";
static NSString *const kChannelDefault = @"ipastrong";
static NSTimeInterval const kDelay     = 0.25;  // بعد تفعيل التطبيق
static NSTimeInterval const kHold       = 2.0;  // مدة بقاء السبلاش
static NSTimeInterval const kFadeIn     = 0.30;
static NSTimeInterval const kFadeOut    = 0.45;

static UIWindow *gWindow;
static BOOL gShown;

static UIColor *IPSColor(uint32_t hex, CGFloat a) {
    return [UIColor colorWithRed:((hex >> 16) & 0xFF) / 255.0 green:((hex >> 8) & 0xFF) / 255.0
                            blue:(hex & 0xFF) / 255.0 alpha:a];
}

static NSDictionary *IPSCredits(void) {
    id d = [NSBundle.mainBundle objectForInfoDictionaryKey:@"IPAStrongCredits"];
    return [d isKindOfClass:NSDictionary.class] ? d : nil;
}

// الكلمة الكبيرة = اسم الناشر بالأحرف الكبيرة بدون مسافات (IPA Strong -> IPASTRONG)
static NSString *IPSBigWord(void) {
    NSDictionary *c = IPSCredits();
    NSString *brand = c[@"brand"] ?: kBrandDefault;
    NSString *up = [[brand uppercaseString] stringByReplacingOccurrencesOfString:@" " withString:@""];
    return up.length ? up : @"IPASTRONG";
}

static NSString *IPSChannel(void) {
    NSDictionary *c = IPSCredits();
    NSString *ch = c[@"channel"] ?: [@"@" stringByAppendingString:kChannelDefault];
    return [ch stringByReplacingOccurrencesOfString:@"@" withString:@""];
}

static NSString *IPSGame(void) {
    NSDictionary *c = IPSCredits();
    id g = c[@"game"];
    return [g isKindOfClass:NSString.class] ? g : nil;
}

@interface IPSSplashController : UIViewController
@end

@implementation IPSSplashController

- (UILabel *)label:(NSString *)t size:(CGFloat)s weight:(UIFontWeight)w color:(UIColor *)col {
    UILabel *l = [UILabel new];
    l.text = t;
    l.numberOfLines = 0;
    l.textAlignment = NSTextAlignmentCenter;
    l.font = [UIFont systemFontOfSize:s weight:w];
    l.textColor = col;
    l.translatesAutoresizingMaskIntoConstraints = NO;
    return l;
}

- (void)viewDidLoad {
    [super viewDidLoad];
    self.view.backgroundColor = UIColor.blackColor;

    UILabel *portby = [self label:@"iOS PORT BY" size:20 weight:UIFontWeightSemibold color:[UIColor colorWithWhite:1 alpha:0.75]];
    UILabel *brand  = [self label:IPSBigWord() size:54 weight:UIFontWeightHeavy color:IPSColor(0xFFC400, 1)];
    UILabel *chan   = [self label:[NSString stringWithFormat:@"قناة %@ — تابعونا للمزيد", IPSChannel()]
                             size:18 weight:UIFontWeightMedium color:[UIColor colorWithWhite:1 alpha:0.6]];
    [self.view addSubview:portby];
    [self.view addSubview:brand];
    [self.view addSubview:chan];

    UILayoutGuide *safe = self.view.safeAreaLayoutGuide;
    [NSLayoutConstraint activateConstraints:@[
        [brand.centerXAnchor constraintEqualToAnchor:self.view.centerXAnchor],
        [brand.centerYAnchor constraintEqualToAnchor:self.view.centerYAnchor],
        [brand.leadingAnchor constraintGreaterThanOrEqualToAnchor:safe.leadingAnchor constant:20],
        [brand.trailingAnchor constraintLessThanOrEqualToAnchor:safe.trailingAnchor constant:-20],
        [portby.centerXAnchor constraintEqualToAnchor:brand.centerXAnchor],
        [portby.bottomAnchor constraintEqualToAnchor:brand.topAnchor constant:-6],
        [chan.centerXAnchor constraintEqualToAnchor:brand.centerXAnchor],
        [chan.topAnchor constraintEqualToAnchor:brand.bottomAnchor constant:12],
        [chan.leadingAnchor constraintGreaterThanOrEqualToAnchor:safe.leadingAnchor constant:20],
        [chan.trailingAnchor constraintLessThanOrEqualToAnchor:safe.trailingAnchor constant:-20],
    ]];

    NSString *game = IPSGame();
    if (game) {
        UILabel *gl = [self label:game size:12 weight:UIFontWeightRegular color:[UIColor colorWithWhite:1 alpha:0.45]];
        [self.view addSubview:gl];
        [NSLayoutConstraint activateConstraints:@[
            [gl.centerXAnchor constraintEqualToAnchor:self.view.centerXAnchor],
            [gl.leadingAnchor constraintEqualToAnchor:safe.leadingAnchor constant:24],
            [gl.trailingAnchor constraintEqualToAnchor:safe.trailingAnchor constant:-24],
            [safe.bottomAnchor constraintEqualToAnchor:gl.bottomAnchor constant:20],
        ]];
    }
}

- (UIStatusBarStyle)preferredStatusBarStyle { return UIStatusBarStyleLightContent; }
- (BOOL)prefersStatusBarHidden { return YES; }

@end

static void IPSDismiss(void) {
    if (!gWindow) return;
    [UIView animateWithDuration:kFadeOut animations:^{ gWindow.alpha = 0; } completion:^(BOOL f) {
        gWindow.hidden = YES;
        gWindow.rootViewController = nil;
        gWindow = nil;
    }];
}

static UIWindowScene *IPSActiveScene(void) API_AVAILABLE(ios(13.0)) {
    UIWindowScene *fallback = nil;
    for (UIScene *scene in UIApplication.sharedApplication.connectedScenes) {
        if (![scene isKindOfClass:UIWindowScene.class]) continue;
        if (scene.activationState == UISceneActivationStateForegroundActive) return (UIWindowScene *)scene;
        if (!fallback) fallback = (UIWindowScene *)scene;
    }
    return fallback;
}

static void IPSShowSplash(void) {
    if (gShown || gWindow) return;

    UIWindow *window = nil;
    if (@available(iOS 13.0, *)) {
        UIWindowScene *scene = IPSActiveScene();
        if (scene) window = [[UIWindow alloc] initWithWindowScene:scene];
    }
    if (!window) window = [[UIWindow alloc] initWithFrame:UIScreen.mainScreen.bounds];
    gShown = YES;
    window.windowLevel = UIWindowLevelAlert + 100;
    window.backgroundColor = UIColor.blackColor;
    window.userInteractionEnabled = NO;   // ما يمسك أي لمسة — آمن للألعاب
    window.rootViewController = [IPSSplashController new];
    window.alpha = 0;
    gWindow = window;
    [window makeKeyAndVisible];
    [UIView animateWithDuration:kFadeIn animations:^{ window.alpha = 1; }];

    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(kHold * NSEC_PER_SEC)),
                   dispatch_get_main_queue(), ^{ IPSDismiss(); });
}

__attribute__((constructor))
static void IPSSplashInit(void) {
    if (![NSBundle.mainBundle.bundlePath hasSuffix:@".app"]) return;  // التطبيق نفسه فقط
    [NSNotificationCenter.defaultCenter addObserverForName:UIApplicationDidBecomeActiveNotification
                                                    object:nil queue:NSOperationQueue.mainQueue
                                                usingBlock:^(NSNotification *note) {
        if (gShown) return;
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(kDelay * NSEC_PER_SEC)),
                       dispatch_get_main_queue(), ^{
            if (UIApplication.sharedApplication.applicationState == UIApplicationStateActive) IPSShowSplash();
        });
    }];
}
