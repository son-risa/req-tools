#!/bin/bash
# Catalog of the 6 intake points for device-only promises. Run at amate-apple's root after scripts/prepare-qm.sh (counts the tree that gets built)
# bash <req-tools>/systems/amate-apple/intake.sh. See "Where device-only promises are found" in README.md
set -u
Q=Generated/qm/QM
run() { echo "== $1"; shift; "$@" | sed 's/^/  /'; }
n() { "$@" | wc -l | tr -d ' '; }
c1() { command grep -nE 'UsageDescription:|aps-environment:|UIBackgroundModes:|CFBundleURLSchemes:|ITSAppUsesNonExemptEncryption:|NSAppTransportSecurity|associated-domains' project.yml; command grep -nE '<string>NSPrivacyAccessedAPICategory|NSPrivacyTracking|NSPrivacyCollectedDataTypes' $Q/PrivacyInfo.xcprivacy; }
c2() { command grep -rnE 'kSecAttr(Service|Account|Accessible)|SecItem(Add|Update|Delete|CopyMatching)\(|vault\.delete\(\)|SessionVault\(account' $Q Amate --include=*.swift; }
c3() { command grep -rnE 'FileProtectionType\.|completeFileProtection|isExcludedFromBackup = |removeItem\(at|removeObject\(forKey' $Q Amate --include=*.swift; }
c4() { command grep -nE 'CFBundleURLSchemes:' project.yml; command grep -rnE 'associated-domains|applinks:|onOpenURL|handlesExternalEvents|continueUserActivity|callback: \.customScheme|callbackScheme: "|didReceive response: UNNotificationResponse|willPresent notification: UNNotification' $Q Amate --include=*.swift; }
c5() { command grep -rnE 'URLSession\.shared|URLSession\(configuration|factory\.peerConnection\(|registerForRemoteNotifications\(\)|ASWebAuthenticationSession\(' $Q Amate --include=*.swift; }
c6() { command grep -nE 'NSAppTransportSecurity|NSAllows' project.yml; command grep -rnE 'scheme == "https"|statusCode == 401|willPerformHTTPRedirection|httpCookieStorage = nil|httpShouldSetCookies = false|urlCache = nil|isLocalDevelopmentHost\(host\)' $Q Amate --include=*.swift; }
for i in 1 2 3 4 5 6; do echo "## $i: $(n c$i) 行"; c$i | sed 's/^/  /'; done
