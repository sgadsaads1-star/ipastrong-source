#import <UIKit/UIKit.h>

// StrongGram: sideloaded installs have no App Store receipt, so iOS reports
// ".../StoreKit/sandboxReceipt". Instagram treats that as a TestFlight build and
// shows the blocking "It's time to update Instagram Beta" screen.

%hook NSBundle
- (NSURL *)appStoreReceiptURL {
    NSURL *url = %orig;
    if (url && [[url lastPathComponent] isEqualToString:@"sandboxReceipt"]) {
        return [[url URLByDeletingLastPathComponent] URLByAppendingPathComponent:@"receipt"];
    }
    return url;
}
%end

// Safety net: never present TestFlight nag/update screens.
%hook UIViewController
- (void)presentViewController:(UIViewController *)vc animated:(BOOL)animated completion:(void (^)(void))completion {
    if (vc && [NSStringFromClass([vc class]) rangeOfString:@"TestFlight"].location != NSNotFound) {
        NSLog(@"[StrongGram] Blocked TestFlight screen: %@", NSStringFromClass([vc class]));
        if (completion) completion();
        return;
    }
    %orig;
}
%end
