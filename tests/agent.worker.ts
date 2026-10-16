import { runChat } from '../lib/agent';
import { resolveConfig } from '../lib/providers';

// This worker exercises the native Workers fetch implementation. The test
// runner intercepts every outbound request and never contacts a model service.
export default {
  async fetch(request: Request) {
    const provider = new URL(request.url).searchParams.get('provider');
    if (provider !== 'qwen' && provider !== 'deepseek') {
      return Response.json({ error: 'Unknown test provider' }, { status: 400 });
    }
    const config = resolveConfig({
      MODEL_PIPELINE: 'single',
      VISION_PROVIDER: provider,
      VISION_API_KEY: `worker-test-${provider}-not-a-real-key`,
    });
    try {
      const result = await runChat({
        mode: 'live',
        bodyPart: '胸部',
        projection: 'PA',
        clinicalContext: '虚构教学材料',
        observations: '仅用于测试请求流程，没有提供影像。',
        question: '',
        consent: true,
        messages: [{ role: 'user', content: '请说明本次资料的局限。' }],
      }, config);
      return Response.json(result);
    } catch (error) {
      return Response.json({ error: error instanceof Error ? error.message : 'Unexpected failure' }, { status: 400 });
    }
  },
};
