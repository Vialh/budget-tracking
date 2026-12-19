plugins { id("com.android.application") version "9.1.0" }
android {
    namespace = "app.budgetly"
    compileSdk { version = release(36) { minorApiLevel = 1 } }
    defaultConfig {
        applicationId = "app.budgetly.companion"
        minSdk = 28
        targetSdk = 36
        versionCode = 2
        versionName = "0.2"
    }
}
dependencies {
    implementation("androidx.core:core:1.15.0")
    implementation("com.google.android.gms:play-services-mlkit-text-recognition:19.0.2")
    testImplementation("junit:junit:4.13.2")
}
