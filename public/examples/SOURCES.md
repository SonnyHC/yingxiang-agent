# Public radiograph examples — source and license record

Verified 2026-10-16. These are three real, previously public ordinary radiographs, not AI-generated pictures or diagrams. The files below are byte-for-byte copies of the reviewed originals, with neutral local filenames. No pixels were cropped, annotated, rotated, enhanced or synthesized.

All three original file pages explicitly apply **CC0 1.0 Universal** to the image itself (not merely to Wikimedia structured metadata). The [official CC0 deed](https://creativecommons.org/publicdomain/zero/1.0/) permits copying, modification and redistribution, including commercial use. Author credit is retained for provenance. No author, hospital, Wikimedia or Creative Commons endorsement is implied.

## Chest

- Local file: `chest-pa.jpg`
- Original: *Normal posteroanterior (PA) chest radiograph (X-ray).jpg*
- [Original file page](https://commons.wikimedia.org/wiki/File:Normal_posteroanterior_(PA)_chest_radiograph_(X-ray).jpg)
- [Reviewed page revision 1125023564](https://commons.wikimedia.org/w/index.php?title=File:Normal_posteroanterior_(PA)_chest_radiograph_(X-ray).jpg&oldid=1125023564)
- [Original image](https://upload.wikimedia.org/wikipedia/commons/a/a1/Normal_posteroanterior_%28PA%29_chest_radiograph_%28X-ray%29.jpg)
- Author: Mikael Häggström. File page states own work and CC0 1.0.
- Source-supported acquisition: chest, posteroanterior (PA). Dx/Sin are laterality markers, not patient identifiers.
- Dimensions: 1929 × 2207 px; 906335 bytes.
- SHA-256: `4cbbcf805291db949e4ff085ca3c7258b2823de21b2857ae684e6c91ff9a38a4`

## Knee

- Local file: `knee-lateral.jpg`
- Original: *X-ray of a normal knee by lateral projection.jpg*
- [Original file page](https://commons.wikimedia.org/wiki/File:X-ray_of_a_normal_knee_by_lateral_projection.jpg)
- [Reviewed page revision 1014407457](https://commons.wikimedia.org/w/index.php?title=File:X-ray_of_a_normal_knee_by_lateral_projection.jpg&oldid=1014407457)
- [Original image](https://upload.wikimedia.org/wikipedia/commons/0/09/X-ray_of_a_normal_knee_by_lateral_projection.jpg)
- Author: Mikael Häggström. File page describes the author's own examination and applies CC0 1.0.
- Source-supported acquisition: right knee, lateral projection. The Dx marker is retained.
- Dimensions: 1133 × 1939 px; 292935 bytes.
- SHA-256: `47d94c6770b3dfe1eef7553e8723e829dfb1b4d7e92b425c366f064d2936d64f`

## Pelvis

- Local file: `pelvis-ap.jpg`
- Original: *X-ray of the pelvis of a 22 months old male - anteroposterior.jpg*
- [Original file page](https://commons.wikimedia.org/wiki/File:X-ray_of_the_pelvis_of_a_22_months_old_male_-_anteroposterior.jpg)
- [Reviewed page revision 1264091029](https://commons.wikimedia.org/w/index.php?title=File:X-ray_of_the_pelvis_of_a_22_months_old_male_-_anteroposterior.jpg&oldid=1264091029)
- [Original image](https://upload.wikimedia.org/wikipedia/commons/5/59/X-ray_of_the_pelvis_of_a_22_months_old_male_-_anteroposterior.jpg)
- Author: Mikael Häggström. File page applies CC0 1.0 and explicitly records consent for online publication.
- Source-supported acquisition: pediatric pelvis, anteroposterior projection. The application maps this to the shared pelvis option 正位; it does not infer an individual left/right side.
- Dimensions: 1271 × 1023 px; 292451 bytes.
- SHA-256: `c707348c5c7df450800195b14cd110bca4b3cc041e4c189a253521212a9f6efb`

## Privacy and content inspection

Each complete image was visually inspected. No burned-in name, birth date, medical record/accession number, contact detail or face was observed. Only the chest and knee contain direction markers. JPEG segment inspection found only the standard 14-byte JFIF APP0 payload; there are no EXIF, XMP, IPTC, comment or DICOM metadata segments. The filenames used by the application contain no patient identity. Source URLs and author credit are displayed for licensing, not sent as clinical history by the example data.

CC0 addresses copyright, not third-party privacy rights; it is not itself proof of de-identification. This record describes the visible-image and metadata inspection actually performed. The public source pages remain the provenance record. This does not constitute a clinical quality certification.

## Application use

Each `clinicalContext` starts with **【公开影像资料】**, which gives the body part, projection, and any demographic details taken from the sources above. **【模拟病史】** introduces a fictional teaching scenario written for this application. The symptoms, timeline, and reason for the visit all belong to that scenario. The source images have no accompanying patient history in this collection. Each example starts with an empty observation field so the reader can record findings after viewing the image. The original filenames above are retained for provenance only.

Selecting an example loads its image and teaching history. The three files in `prepared/` hold the viewer copies made from the source JPEGs using Chrome 158 Canvas, the uploader's 2000-pixel maximum edge, black background and JPEG quality 0.9. The version in each filename is the first 12 hexadecimal digits of the displayed JPEG's SHA-256. The original JPEGs above retain their original bytes.

Web clients can submit a verified, unmodified viewer copy by its versioned ID. The API expands that ID to the JPEG from the same static file before the usual image checks and analysis. Local uploads, privacy-masked images and desktop submissions send their displayed image data inline.
