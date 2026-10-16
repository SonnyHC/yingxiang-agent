import { decodeDicom, DicomError } from './dicom';

// Dedicated worker receives one local buffer and returns pixels + closed-code hints.
// No network, storage, logging, raw tags, patient fields or original buffer responses.
self.onmessage = (event: MessageEvent<ArrayBuffer>) => {
  try {
    const result = decodeDicom(event.data);
    self.postMessage({ ok: true, result }, { transfer: [result.rgba.buffer] });
  } catch (error) {
    self.postMessage({ ok: false, code: error instanceof DicomError ? error.code : 'format' });
  }
};
