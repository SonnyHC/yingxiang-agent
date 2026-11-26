import { execute, errorBody } from './runtime';

function emit(event: unknown) {
  process.stdout.write(JSON.stringify(event) + '\n');
}

// Each sidecar serves one operation. Closing the window or cancelling terminates
// that process and its outbound connections. Only the anonymous install ID persists.
try {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > 12_001_024) throw new Error('输入超过大小限制。');
    chunks.push(bytes);
  }
  const request = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const data = await execute(request.method, request.input, request.installId, progress => emit({ type: 'progress', progress }));
  emit({ type: 'result', data });
} catch (error) {
  emit({ type: 'error', ...errorBody(error) });
}
