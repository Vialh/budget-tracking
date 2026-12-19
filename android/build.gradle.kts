plugins { id("com.android.application") version "9.1.0" }
android {
    namespace = "app.budgetly"
    compileSdk { version = release(36) { minorApiLevel = 1 } }
    defaultConfig {
        applicationId = "app.budgetly.companion"
        minSdk = 28
        targetSdk = 36
        versionCode = 1
        versionName = "0.1"
    }
}
dependencies { testImplementation("junit:junit:4.13.2") }
