# Budgetly for Android · personal test build

This companion requires Android 9 or later. The test APK targets the Budgetly production site. It is signed with the developer PC’s Android Studio test key. Use only your own build or the signed-in Budgetly download. Keep Play Protect enabled.

## Android 0.2

Open **Add transaction** on the paired phone. Quick Add, Screenshot, Scan receipt and Paste text work with paired peso wallets even if notification tracking is paused. Unpaired phones can preview the form without saving. Install as an update using the same signing key to retain the existing pairing.

The camera uses a temporary private photo. The system picker grants access to the image you choose. Google Play services may need to download its on-device Latin text recognition model before the first scan. If recognition fails, retry online or enter the details yourself. Payment text and images are not uploaded. Check the suggested merchant, amount, date, category and wallet, then save. Missing dates default to today in Manila. If the category does not exist in Budgetly, the entry is uncategorized.

Only reviewed details are added to the encrypted sync queue. Check the sync status before assuming a transaction was recorded. A matching amount, direction, date and wallet prompts a duplicate review. Skip an accidental copy or explicitly save a separate payment. Earlier alerts and matching automatic payments may be held in Pending on the website. Transfers and account management remain on the website.

## First run

1. Sign in at https://budget-tracking-blond.vercel.app/profile on the phone. Under Accounts, create each peso wallet once with its current balance. Tracking handles new alerts only. The profile must already use PHP. Switching currency does not convert older amounts.
2. Open Android tracking, download the APK and install it. If Android restricts notification access, check your device policy. Do not disable device protections.
3. In Android tracking, map each provider to its matching account and generate a code. Only one phone is active. A new code revokes the old pairing immediately.
4. Enter the 16 characters in the app within five minutes. Enable only the desired wallets and grant Android notification access if you agree. The system permission is broad. Budgetly filters by package before inspecting alert text.
5. Use Check connection and Preview without saving. Neither adds a transaction. For a cautious first test, switch off automatic expenses. Look for a review card after your next normal payment. Approve it once and refresh Transactions on the website.
6. Turn automatic expenses back on when satisfied. Income starts in review mode. Skip transfers between your own accounts and record one transfer on the website. Edit or delete incorrect entries there.

## Limits and privacy

The app matches selected English peso alerts from GCash, GoTyme, MariBank and Maya. These are heuristics tested on synthetic examples. A provider may hide or change its wording. Unclear payment alerts go to review instead of being dropped. The Sync card shows whether the last wallet alert was recorded, held or skipped, and why. It never shows or stores the alert text. No SMS, bank sign-in, historic import or direct account balance access is used. Never rely on notification tracking as your bank statement.

A matched record contains wallet, direction, centavos, notification time, a category hint and a hash for duplicate detection. The encrypted phone queue holds up to 200 entries. Repeated references are deduplicated. Identical messages without references use a two-minute bucket and can be missed or duplicated. The server accepts up to 31 days of offline history, dated in Manila time. Relaunch after restarting if synchronization is delayed.

Disconnect in Profile to invalidate server access. Forget this phone clears local entries including unsynced ones. Revoke Android notification access separately. Pair again after 90 days or a session-version change.

## Development

Use JDK 17 or newer with Gradle 9.3.1, Android SDK 36.1 and AGP 9.1.0. From the repository root run `gradle -p android testDebugUnitTest assembleDebug assembleRelease`. The release output must be signed before installation. Keep private signing keys outside the repository. The authenticated web download serves the versioned binary in android/distribution. Replace it after building, signing and verifying an update. Increase versionCode for updates. The Gradle build does not publish a new binary automatically.