export class AnalysisRequestError extends Error {
  readonly retryable: boolean;

  constructor(message: string, retryable = false) {
    super(message);
    this.retryable = retryable;
  }
}

// Compare the UTF-8 JSON sent over the network, including base64 and case text.
export function checkAnalysisBody(body: string, byteLimit?: number) {
  if (!byteLimit) return;
  const bytes = new Blob([body]).size;
  if (bytes > byteLimit) {
    throw new AnalysisRequestError(`这组资料编码后为 ${(bytes / 1_000_000).toFixed(2)} MB，超过当前网页版单次提交上限 ${byteLimit / 1_000_000} MB。请减少影像张数或压缩后重新导入。本次未发送。`);
  }
}

export function analysisHttpError(status: number, detail?: string, code?: string) {
  const message = typeof detail === "string" ? detail.trim() : "";
  if (status === 413) return new AnalysisRequestError("上传的资料过大，超过服务端单次提交上限（HTTP 413）。请减少影像张数或压缩后重新导入。");
  if (status === 401) return new AnalysisRequestError("阅片服务返回 HTTP 401，请联系管理员核对服务访问配置。");
  if (code === "MODEL_NOT_CONFIGURED") return new AnalysisRequestError(message || "模型尚未配置，请核对配置后提交。");
  if (code === "MODEL_TEMPORARILY_UNAVAILABLE" || code === "MODEL_CONNECTION_ERROR" || code === "ANALYSIS_BUSY") {
    return new AnalysisRequestError(message || "服务暂时繁忙，请稍后重试。", true);
  }
  if (code === "ANALYSIS_TIMEOUT") return new AnalysisRequestError(message || "模型处理超时，请稍后重试。", true);
  if (status === 504) return new AnalysisRequestError("分析网关等待超时（HTTP 504）。可以稍后重试本次分析。", true);
  const retryable = status === 408 || status === 429 || status >= 500;
  const fallback = retryable ? `分析服务暂时未完成请求（HTTP ${status}），请稍后重试。` : `分析服务拒绝了本次提交（HTTP ${status}）。`;
  return new AnalysisRequestError(message || fallback, retryable);
}

export function analysisFailure(error: unknown, receivedResponse: boolean) {
  if (error instanceof AnalysisRequestError) return error;
  if (error instanceof SyntaxError) return new AnalysisRequestError("服务返回的数据格式不完整，请重试。", true);
  if (error instanceof Error) {
    if (/load failed|failed to fetch|fetch failed|network\s?error|network request failed|network connection was lost|terminated|connection reset/i.test(error.message) || error.name === "NetworkError") {
      return new AnalysisRequestError(receivedResponse
        ? "接收分析结果时连接中断。影像和病史已保留，可重试本次分析。"
        : "连接中断，网页未收到服务器响应。影像和病史已保留，可重试本次分析。", true);
    }
    if (error instanceof TypeError) return new AnalysisRequestError("服务返回的数据格式有误，请重试。", true);
    return new AnalysisRequestError(error.message);
  }
  return new AnalysisRequestError("全片分析连接中断，请检查网络后重试。", true);
}
