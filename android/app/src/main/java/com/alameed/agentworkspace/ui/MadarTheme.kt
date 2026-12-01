package com.alameed.agentworkspace.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.sp

object MadarColors {
    val PrimaryBlue = Color(0xFF2563EB)
    val Emerald = Color(0xFF10B981)
    val Amber = Color(0xFFF59E0B)
    val DangerRed = Color(0xFFDC2626)
    val SurfaceBg = Color(0xFFF8FAFF)
    val CardBg = Color(0xFFFFFFFF)
    val TextPrimary = Color(0xFF0F172A)
    val TextMuted = Color(0xFF475569)
    val BorderLight = Color(0xFFE2E8F0)
}

private val MadarLightColorScheme = lightColorScheme(
    primary = MadarColors.PrimaryBlue,
    onPrimary = Color.White,
    secondary = MadarColors.Emerald,
    onSecondary = Color.White,
    tertiary = MadarColors.Amber,
    background = MadarColors.SurfaceBg,
    onBackground = MadarColors.TextPrimary,
    surface = MadarColors.CardBg,
    onSurface = MadarColors.TextPrimary,
    surfaceVariant = Color(0xFFF1F5F9),
    onSurfaceVariant = MadarColors.TextMuted,
    error = MadarColors.DangerRed,
    outline = MadarColors.BorderLight,
)

private val MadarTypography = Typography(
    titleLarge = TextStyle(
        fontSize = 20.sp,
        fontWeight = FontWeight.Bold,
        lineHeight = 28.sp,
    ),
    titleMedium = TextStyle(
        fontSize = 16.sp,
        fontWeight = FontWeight.Bold,
        lineHeight = 22.sp,
    ),
    bodyMedium = TextStyle(
        fontSize = 14.sp,
        lineHeight = 20.sp,
    ),
    labelMedium = TextStyle(
        fontSize = 12.sp,
        fontWeight = FontWeight.SemiBold,
    ),
)

@Composable
fun MadarTheme(content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
        MaterialTheme(
            colorScheme = MadarLightColorScheme,
            typography = MadarTypography,
            content = content,
        )
    }
}
