# Madar Android Native — Targeted R8 / ProGuard Rules (Phase 5 Release Readiness)
# Note: Only targeted rules required by reflection/serialization libraries are kept.

# Preserve source line numbers cleanly for crash diagnostics
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# Kotlinx Serialization (JSON DTOs & Retrofit converter)
-keepattributes *Annotation*,InnerClasses
-dontnote kotlinx.serialization.SerializationKt
-keep,includedescriptorclasses class com.alameed.agentworkspace.network.**$$serializer { *; }
-keep,includedescriptorclasses class com.alameed.agentworkspace.data.**$$serializer { *; }
-keep,includedescriptorclasses class com.alameed.agentworkspace.session.**$$serializer { *; }
-keepclassmembers class com.alameed.agentworkspace.network.** {
    *** Companion;
}
-keepclassmembers class com.alameed.agentworkspace.data.** {
    *** Companion;
}
-keepclassmembers class com.alameed.agentworkspace.session.** {
    *** Companion;
}
-keepclasseswithmembers class com.alameed.agentworkspace.network.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-keepclasseswithmembers class com.alameed.agentworkspace.data.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-keepclasseswithmembers class com.alameed.agentworkspace.session.** {
    kotlinx.serialization.KSerializer serializer(...);
}
-if @kotlinx.serialization.Serializable class **
-keepclassmembers class <1> {
    static <1>$Companion Companion;
}

# Retrofit 2 (service interface proxy & HTTP annotations)
-keepattributes Signature,Exceptions
-keep interface com.alameed.agentworkspace.network.MadarApiService { *; }
-keepclassmembers,allowshrinking,allowobfuscation interface * {
    @retrofit2.http.* <methods>;
}
-dontwarn org.codehaus.mojo.animal_sniffer.IgnoreJRERequirement
-dontwarn javax.annotation.**
-dontwarn kotlin.Unit
-dontwarn retrofit2.Platform
-dontwarn retrofit2.Platform$Java8

# OkHttp 4 & Okio optional platform warnings
-dontwarn okhttp3.internal.platform.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**

# Kotlin Coroutines DebugProbes
-dontwarn java.lang.instrument.ClassFileTransformer
-dontwarn sun.misc.SignalHandler
-dontwarn java.lang.instrument.Instrumentation
-dontwarn sun.misc.Signal

# Jetpack DataStore Preferences Protobuf schemas
-keepclassmembers class * extends androidx.datastore.preferences.protobuf.GeneratedMessageLite {
    <fields>;
}
-dontwarn androidx.datastore.preferences.protobuf.**

# ViewModel Factory
-keep class com.alameed.agentworkspace.ui.MainViewModel { *; }
-keep class com.alameed.agentworkspace.ui.MainViewModel$Factory { *; }
