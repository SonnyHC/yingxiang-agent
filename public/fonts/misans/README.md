# MiSans static webfonts

Downloaded without changing font bytes from emfont's public static WOFF2 service.

- Catalog: https://font.emtech.cc/info/MiSans
- Regular CSS: https://font.emtech.cc/css/MiSans/400
- Medium CSS: https://font.emtech.cc/css/MiSans/500
- Official font: https://hyperos.mi.com/font/zh/details/sc
- Official embedding FAQ: https://hyperos.mi.com/font/en/faq/
- License: MiSans-License.pdf (official MiSans Font Intellectual Property License Agreement).

The CSS files retain every original unicode-range, weight, style, and font-display value. Only src URLs are rewritten to relative paths. WOFF2 files are unchanged; provenance.json records source URLs, byte sizes, and SHA-256 digests.

The application font declarations are in app/fonts.css and reference these local versioned directories. Unicode-range lets browsers load only the segments required by the displayed content. This package includes no dynamic text collection, JavaScript loader, or runtime call to a font provider.

MiSans requires software attribution. Suggested attribution: 中文字体：MiSans。

Do not describe the fonts as Apache-2.0: that license applies to the emfont software, while MiSans uses its own license. Do not modify font outlines or regenerate custom subsets. Preserve the license and provenance with the application.
