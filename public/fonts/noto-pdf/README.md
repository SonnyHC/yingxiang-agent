# PDF export font

Yuepian PDF Sans SC Regular is a static weight-400 instance of Noto Sans SC,
renamed to distinguish this derived font. Generated with FontTools 4.62.1
`fontTools.varLib.instancer.instantiateVariableFont(..., {'wght': 400})`;
font name records 1, 2, 3, 4, 6, 16 and 17 were updated. Glyph outlines are
the upstream design at the selected weight; no characters were removed.

- Source: https://github.com/google/fonts/blob/main/ofl/notosanssc/NotoSansSC%5Bwght%5D.ttf
- License: SIL Open Font License 1.1, included as `OFL.txt`.
- Loaded from this application's own origin only when exporting a PDF. No report text is sent to a font or conversion service.
- PDF export embeds the complete static font for portable Chinese text rendering, selection and searching. Runtime subsetting produced missing composite glyphs in renderer checks and is deliberately disabled. A typical report is about 6 MiB. The website UI continues to use its existing fonts.
- SHA-256 of `YuepianPDFSansSC-Regular.ttf`: `265bb5994abe509df85522718959d73073e085de3e31384825e9d0f4fab930e3`.
