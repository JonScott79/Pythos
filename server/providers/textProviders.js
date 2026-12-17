/**
 * server/providers/textProviders.js
 *
 * Modular Text Inference Providers (Groq SSE + Non-Stream, Gemini, Ollama) (Phase D — v1.9.19)
 *
 * Extracted from server.js to:
 *  1. Keep provider HTTP/SSE transport cleanly isolated and testable.
 *  2. Synchronize live Groq x-ratelimit-* headers & token usage into providerQuotaTracker.
 *  3. Support incremental SSE token streaming (`onDelta`) for Progressive Verified-Block Streaming.
 */

const { StringDecoder } = require('string_decoder');
const {
  sanitizeErrorDetail,
  classifyProviderFailure,
  PROVIDER_FAILURE_CATEGORIES
} = require('../errorHandler');

function createTextProviders({
  providerPolicy,
  PYTHOS_SYSTEM_PROMPT,
  PYTHOS_COMPACT_VOICE_CORE,
  SERVER_PKG_VERSION,
  getOllamaHost,
  getOllamaHeaders,
  discoverAvailableGeminiModel
}) {
  const quotaTracker = providerPolicy.quotaTracker;

  async function discoverAvailableGroqModel(provider, apiKey) {
    try {
      const res = await fetch('https://api.groq.com/openai/v1/models', {
        headers: { 'Authorization': `Bearer ${apiKey}` }
      });
      if (res.ok) {
        const body = await res.json();
        const ids = (body.data || []).map(m => m.id);
        console.log('[GROQ DISCOVERY] Available models for this key:', ids.join(', '));
        const preferred = provider.name === 'groq-text-fallback'
          ? [
              'openai/gpt-oss-20b',
              'qwen/qwen3.8-27b',
              'allam-2-7b',
              'openai/gpt-oss-120b'
            ]
          : [
              'openai/gpt-oss-120b',
              'openai/gpt-oss-20b',
              'qwen/qwen3.8-27b',
              'allam-2-7b',
              'llama-3.3-70b-versatile',
              'llama-3.1-8b-instant',
              'llama3-8b-8192'
            ];
        for (const pref of preferred) {
          if (ids.includes(pref)) return pref;
        }
        const chatCandidate = ids.find(id =>
          !id.includes('whisper') &&
          !id.includes('guard') &&
          !id.includes('distil') &&
          !id.includes('orpheus')
        );
        if (chatCandidate) return chatCandidate;
      }
    } catch (discErr) {
      console.warn('[GROQ DISCOVERY] Failed to query /models:', discErr.message);
    }
    return null;
  }

  /**
   * Executes a text reasoning call against Groq (supports both standard JSON and live SSE streaming).
   * Automatically syncs upstream rate-limit headers & token usage into providerQuotaTracker.
   */
  async function executeGroqTextCall(provider, { messages, options, timeoutMs = 20000, signal, onDelta = null }) {
    const groqApiKey = providerPolicy.getGroqApiKey();
    if (!groqApiKey) {
      const err = new Error('Groq API key is not configured');
      err.statusCode = 401;
      throw err;
    }

    let targetModel = provider.model || process.env.GROQ_TEXT_MODEL || 'openai/gpt-oss-120b';
    if (
      targetModel.includes('llama-guard') ||
      targetModel.includes('prompt-guard') ||
      (provider.name === 'groq-text' && (targetModel.includes('llama-3.3-70b') || targetModel.includes('llama-3.1-8b')))
    ) {
      targetModel = 'openai/gpt-oss-120b';
    }

    const textMessages = messages.map(m => {
      if (m.images && m.images.length > 0) {
        const { images, ...rest } = m;
        return rest;
      }
      if (m.role === 'system' && m.content && m.content.length > 3000) {
        const appendedDirectives = m.content.startsWith(PYTHOS_SYSTEM_PROMPT)
          ? m.content.slice(PYTHOS_SYSTEM_PROMPT.length).trim()
          : m.content;
        const compactSystemPrompt = `${PYTHOS_COMPACT_VOICE_CORE}\n\n${appendedDirectives}`;
        return { role: 'system', content: compactSystemPrompt };
      }
      return { role: m.role, content: m.content || '' };
    });

    const wantSseStream = typeof onDelta === 'function';
    const isReasoningModel = targetModel.includes('gpt-oss') || targetModel.includes('o1') || targetModel.includes('o3');
    const maxAllowedForModel = (isReasoningModel || targetModel.includes('qwen')) ? 8192 : 4096;
    const payloadObj = {
      model: targetModel,
      messages: textMessages,
      temperature: typeof options?.temperature === 'number' ? options.temperature : 0.25,
      max_tokens: Math.min(options?.num_predict || options?.max_tokens || maxAllowedForModel, maxAllowedForModel),
      stream: wantSseStream
    };
    if (isReasoningModel) {
      payloadObj.reasoning_effort = 'low';
    }
    if (wantSseStream) {
      payloadObj.stream_options = { include_usage: true };
    }
    let groqPayload = JSON.stringify(payloadObj);

    const groqHttps = require('https');
    const executeCall = () => new Promise((resolveGroq, rejectGroq) => {
      const callStart = Date.now();
      const groqReq = groqHttps.request({
        hostname: 'api.groq.com',
        port: 443,
        path: '/openai/v1/chat/completions',
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${groqApiKey}`,
          'Content-Type': 'application/json',
          'User-Agent': `Pythos-Backup/${SERVER_PKG_VERSION}`,
          'Content-Length': Buffer.byteLength(groqPayload)
        },
        timeout: timeoutMs
      }, (gRes) => {
        if (quotaTracker && gRes.headers) {
          quotaTracker.syncProviderHeaders(provider.name, gRes.headers);
        }
        if (typeof gRes.setEncoding === 'function') gRes.setEncoding('utf8');
        const gDecoder = new StringDecoder('utf8');

        // Error responses (429 / 4xx / 5xx) are always buffered as JSON/text
        if (gRes.statusCode >= 400) {
          let errBody = '';
          gRes.on('data', chunk => errBody += (typeof chunk === 'string' ? chunk : gDecoder.write(chunk)));
          gRes.on('end', () => {
            errBody += gDecoder.end();
            if (gRes.statusCode === 429) {
              const err = new Error(`RATE_LIMIT: ${errBody}`);
              err.statusCode = 429;
              err.status = 429;
              err.body = errBody;
              if (gRes.headers['retry-after']) {
                err.retryAfter = parseInt(gRes.headers['retry-after'], 10);
              } else {
                const durMatch = String(errBody || '').match(/try\s+again\s+in\s+(?:(\d+)h)?(?:(\d+)m)?(\d+(?:\.\d+)?)s/i);
                if (durMatch) {
                  const hrs = parseInt(durMatch[1] || '0', 10);
                  const mins = parseInt(durMatch[2] || '0', 10);
                  const secs = Math.ceil(parseFloat(durMatch[3] || '0'));
                  const totalSec = hrs * 3600 + mins * 60 + secs;
                  if (totalSec > 0) err.retryAfter = Math.min(totalSec, 3600);
                }
              }
              return rejectGroq(err);
            }
            console.error(`[GROQ API ERROR] Model: ${targetModel}, Status: ${gRes.statusCode}, Body: ${errBody}`);
            const err = new Error(`Groq Text returned ${gRes.statusCode}: ${errBody}`);
            err.statusCode = gRes.statusCode;
            err.status = gRes.statusCode;
            err.body = errBody;
            return rejectGroq(err);
          });
          return;
        }

        // SSE streaming path (Phase D Progressive Verified-Block Streaming)
        const respCt = String(gRes.headers['content-type'] || '').toLowerCase();
        if (payloadObj.stream && respCt.includes('text/event-stream')) {
          let sseBuf = '';
          let fullText = '';
          let reasoningFallback = '';
          let finishReason = null;
          let streamUsage = null;

          const handleSseLine = (rawLine) => {
            const line = rawLine.trim();
            if (!line || !line.startsWith('data:')) return;
            const dataStr = line.slice(5).trim();
            if (!dataStr || dataStr === '[DONE]') return;
            try {
              const evt = JSON.parse(dataStr);
              const choice = evt.choices?.[0];
              const delta = choice?.delta;
              if (delta?.content) {
                fullText += delta.content;
                try { onDelta(delta.content); } catch (_) {}
              } else if (delta?.reasoning) {
                reasoningFallback += delta.reasoning;
              }
              if (choice?.finish_reason) {
                finishReason = choice.finish_reason;
              }
              if (evt.usage) {
                streamUsage = evt.usage;
              } else if (evt.x_groq?.usage) {
                streamUsage = evt.x_groq.usage;
              }
            } catch (_) {}
          };

          gRes.on('data', (chunk) => {
            sseBuf += (typeof chunk === 'string' ? chunk : gDecoder.write(chunk));
            const lines = sseBuf.split('\n');
            sseBuf = lines.pop();
            for (const l of lines) handleSseLine(l);
          });
          gRes.on('end', () => {
            sseBuf += gDecoder.end();
            if (sseBuf.trim()) handleSseLine(sseBuf);
            const finalContent = fullText.trim() ? fullText : reasoningFallback;
            const latencyMs = Date.now() - callStart;
            const estTotal = streamUsage?.total_tokens || quotaTracker.estimateMessagesTokens(textMessages, Math.ceil(finalContent.length / 3.6));
            if (quotaTracker) {
              quotaTracker.recordRequestUsage(provider.name, {
                promptTokens: streamUsage?.prompt_tokens || 0,
                completionTokens: streamUsage?.completion_tokens || 0,
                totalTokens: estTotal,
                latencyMs
              });
            }
            if (streamUsage) {
              console.log(`[PROVIDER USAGE] provider=${provider.name} model=${targetModel} stream=sse prompt_tokens=${streamUsage.prompt_tokens || 0} completion_tokens=${streamUsage.completion_tokens || 0} total_tokens=${streamUsage.total_tokens || 0}`);
            }
            resolveGroq({
              model: targetModel,
              content: finalContent,
              provider: provider.name,
              finishReason,
              truncated: finishReason === 'length',
              usage: streamUsage || null,
              streamedSse: true
            });
          });
          return;
        }

        // Standard JSON non-streaming response path
        let gBody = '';
        gRes.on('data', chunk => gBody += (typeof chunk === 'string' ? chunk : gDecoder.write(chunk)));
        gRes.on('end', () => {
          gBody += gDecoder.end();
          try {
            const parsed = JSON.parse(gBody);
            const choice = parsed.choices?.[0];
            let text = choice?.message?.content || '';
            if (!text.trim() && choice?.message?.reasoning) {
              text = choice.message.reasoning;
            }
            const finishReason = choice?.finish_reason;
            const isTruncated = finishReason === 'length';
            const latencyMs = Date.now() - callStart;
            if (parsed.usage) {
              console.log(`[PROVIDER USAGE] provider=${provider.name} model=${targetModel} prompt_tokens=${parsed.usage.prompt_tokens || 0} completion_tokens=${parsed.usage.completion_tokens || 0} total_tokens=${parsed.usage.total_tokens || 0}`);
            }
            if (quotaTracker) {
              quotaTracker.recordRequestUsage(provider.name, {
                promptTokens: parsed.usage?.prompt_tokens || 0,
                completionTokens: parsed.usage?.completion_tokens || 0,
                totalTokens: parsed.usage?.total_tokens || quotaTracker.estimateMessagesTokens(textMessages, Math.ceil(text.length / 3.6)),
                latencyMs
              });
            }
            resolveGroq({
              model: targetModel,
              content: text,
              provider: provider.name,
              finishReason,
              truncated: isTruncated,
              usage: parsed.usage || null,
              streamedSse: false
            });
          } catch (err) {
            rejectGroq(err);
          }
        });
      });

      if (signal) {
        if (signal.aborted) {
          groqReq.destroy();
          return rejectGroq(new Error('AbortError'));
        }
        signal.addEventListener('abort', () => {
          groqReq.destroy();
          rejectGroq(new Error('AbortError'));
        }, { once: true });
      }

      groqReq.on('timeout', () => {
        groqReq.destroy();
        rejectGroq(new Error('ETIMEDOUT'));
      });
      groqReq.on('error', rejectGroq);
      groqReq.write(groqPayload);
      groqReq.end();
    });

    try {
      return await executeCall();
    } catch (firstErr) {
      // If stream_options is rejected by a Groq model variant, retry cleanly without stream_options / stream
      if (firstErr.statusCode === 400 && payloadObj.stream && /stream_options|stream/i.test(String(firstErr.body || firstErr.message || ''))) {
        delete payloadObj.stream_options;
        payloadObj.stream = false;
        groqPayload = JSON.stringify(payloadObj);
        return await executeCall();
      }
      if (firstErr.statusCode === 400 && payloadObj.max_tokens > 4096 && /max_tokens|max_completion_tokens/i.test(String(firstErr.body || firstErr.message || ''))) {
        payloadObj.max_tokens = 4096;
        groqPayload = JSON.stringify(payloadObj);
        return await executeCall();
      }
      if (firstErr.statusCode === 404 || (firstErr.message && firstErr.message.includes('model_not_found'))) {
        console.warn(`[GROQ RETRY] Model '${targetModel}' returned 404 model_not_found. Auto-discovering accessible model...`);
        const discovered = await discoverAvailableGroqModel(provider, groqApiKey);
        if (discovered && discovered !== targetModel) {
          console.log(`[GROQ RETRY] Retrying inference call with discovered accessible model '${discovered}'...`);
          targetModel = discovered;
          payloadObj.model = discovered;
          groqPayload = JSON.stringify(payloadObj);
          return await executeCall();
        }
      }
      throw firstErr;
    }
  }

  /**
   * Executes a text reasoning call against Google Gemini models.
   */
  async function executeGeminiTextCall(provider, { messages, options, timeoutMs = 20000, signal }) {
    const geminiApiKey = providerPolicy.getGeminiApiKey();
    if (!geminiApiKey) {
      const err = new Error('Gemini API key is not configured');
      err.statusCode = 401;
      throw err;
    }

    let currentModel = provider.model || process.env.GEMINI_TEXT_MODEL || 'gemini-3.8-flash';
    const sysMsg = messages.find(m => m.role === 'system');
    const chatMessages = messages.filter(m => m.role !== 'system');

    const contents = [];
    for (const m of chatMessages) {
      const role = m.role === 'assistant' ? 'model' : 'user';
      const text = m.content || '';
      if (!text.trim()) continue;
      if (contents.length > 0 && contents[contents.length - 1].role === role) {
        contents[contents.length - 1].parts.push({ text });
      } else {
        contents.push({ role, parts: [{ text }] });
      }
    }

    const payloadObj = {
      contents,
      generationConfig: {
        temperature: options?.temperature || 0.2,
        maxOutputTokens: Math.min(options?.num_predict || options?.max_tokens || 8192, 8192)
      }
    };
    if (sysMsg && sysMsg.content) {
      payloadObj.systemInstruction = {
        parts: [{ text: sysMsg.content }]
      };
    }

    const geminiPayload = JSON.stringify(payloadObj);
    const geminiHttps = require('https');
    const executeCall = (modelName) => new Promise((resolveGemini, rejectGemini) => {
      const callStart = Date.now();
      const geminiReq = geminiHttps.request({
        hostname: 'generativelanguage.googleapis.com',
        port: 443,
        path: `/v1beta/models/${encodeURIComponent(modelName)}:generateContent?key=${encodeURIComponent(geminiApiKey)}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': `Pythos-Backup/${SERVER_PKG_VERSION}`,
          'Content-Length': Buffer.byteLength(geminiPayload)
        },
        timeout: timeoutMs
      }, (gmRes) => {
        if (typeof gmRes.setEncoding === 'function') gmRes.setEncoding('utf8');
        const gmDecoder = new StringDecoder('utf8');
        let gmBody = '';
        gmRes.on('data', chunk => gmBody += (typeof chunk === 'string' ? chunk : gmDecoder.write(chunk)));
        gmRes.on('end', () => {
          gmBody += gmDecoder.end();
          if (gmRes.statusCode === 429) {
            const err = new Error(`RATE_LIMIT: ${gmBody}`);
            err.statusCode = 429;
            err.status = 429;
            err.body = gmBody;
            if (gmRes.headers['retry-after']) {
              err.retryAfter = parseInt(gmRes.headers['retry-after'], 10);
            }
            return rejectGemini(err);
          }
          if (gmRes.statusCode >= 400) {
            const err = new Error(`Gemini Text returned ${gmRes.statusCode}: ${gmBody}`);
            err.statusCode = gmRes.statusCode;
            err.status = gmRes.statusCode;
            err.body = gmBody;
            return rejectGemini(err);
          }
          try {
            const parsed = JSON.parse(gmBody);
            if (parsed.error) {
              const err = new Error(`Gemini error: ${parsed.error.message || JSON.stringify(parsed.error)}`);
              err.statusCode = parsed.error.code || gmRes.statusCode;
              err.status = err.statusCode;
              err.body = gmBody;
              return rejectGemini(err);
            }
            const candidate = parsed.candidates?.[0];
            const text = candidate?.content?.parts?.[0]?.text || '';
            const finishReason = candidate?.finishReason;
            const isTruncated = finishReason === 'MAX_TOKENS';
            const latencyMs = Date.now() - callStart;
            if (parsed.usageMetadata) {
              console.log(`[PROVIDER USAGE] provider=${provider.name} model=${modelName} prompt_tokens=${parsed.usageMetadata.promptTokenCount || 0} completion_tokens=${parsed.usageMetadata.candidatesTokenCount || 0} total_tokens=${parsed.usageMetadata.totalTokenCount || 0}`);
            }
            if (quotaTracker) {
              quotaTracker.recordRequestUsage(provider.name, {
                promptTokens: parsed.usageMetadata?.promptTokenCount || 0,
                completionTokens: parsed.usageMetadata?.candidatesTokenCount || 0,
                totalTokens: parsed.usageMetadata?.totalTokenCount || quotaTracker.estimateMessagesTokens(messages, Math.ceil(text.length / 3.6)),
                latencyMs
              });
            }
            resolveGemini({
              model: modelName,
              content: text,
              provider: provider.name,
              finishReason,
              truncated: isTruncated,
              usage: parsed.usageMetadata || null
            });
          } catch (err) {
            rejectGemini(err);
          }
        });
      });

      if (signal) {
        if (signal.aborted) {
          geminiReq.destroy();
          return rejectGemini(new Error('AbortError'));
        }
        signal.addEventListener('abort', () => {
          geminiReq.destroy();
          rejectGemini(new Error('AbortError'));
        }, { once: true });
      }

      geminiReq.on('timeout', () => {
        geminiReq.destroy();
        rejectGemini(new Error('ETIMEDOUT'));
      });
      geminiReq.on('error', rejectGemini);
      geminiReq.write(geminiPayload);
      geminiReq.end();
    });

    try {
      return await executeCall(currentModel);
    } catch (callErr) {
      const diag = classifyProviderFailure(callErr);
      if (diag.category === PROVIDER_FAILURE_CATEGORIES.MODEL_NOT_FOUND && typeof discoverAvailableGeminiModel === 'function') {
        const exclusions = [currentModel, ...(Array.isArray(options?.excludeGeminiModels) ? options.excludeGeminiModels : [])];
        const discoveredModel = await discoverAvailableGeminiModel(geminiApiKey, exclusions);
        if (discoveredModel && discoveredModel !== currentModel) {
          console.warn(`[BACKUP TEXT] Gemini model '${currentModel}' unavailable (404). Retrying with discovered model: ${discoveredModel}`);
          return await executeCall(discoveredModel);
        }
      }
      throw callErr;
    }
  }

  /**
   * Executes a text reasoning call against local or upstream Ollama.
   */
  function executeOllamaTextCall({ targetModel, ollamaMessages, effectiveOptions, isStreaming, bufferTokens = false, res, abortController, timeoutMs, onDelta = null }) {
    const payload = JSON.stringify({
      model: targetModel,
      messages: ollamaMessages,
      stream: true,
      options: effectiveOptions
    });

    const ollamaHost = typeof getOllamaHost === 'function' ? getOllamaHost() : (process.env.OLLAMA_HOST || 'http://localhost:11434');
    const isHttps = ollamaHost.startsWith('https://');
    const httpLib = isHttps ? require('https') : require('http');
    const parsedUrl = new URL(`${ollamaHost}/api/chat`);

    const ollamaHeaders = getOllamaHeaders();
    ollamaHeaders['Content-Type'] = 'application/json';
    ollamaHeaders['Content-Length'] = Buffer.byteLength(payload);

    return new Promise((resolve, reject) => {
      const callStart = Date.now();
      let isFirstChunk = true;

      const ollamaReq = httpLib.request({
        hostname: parsedUrl.hostname,
        port: parsedUrl.port || (isHttps ? 443 : 80),
        path: parsedUrl.pathname,
        method: 'POST',
        headers: ollamaHeaders,
        timeout: timeoutMs
      }, (resUpstream) => {
        if (typeof resUpstream.setEncoding === 'function') resUpstream.setEncoding('utf8');
        const upstreamDecoder = new StringDecoder('utf8');
        const errDecoder = new StringDecoder('utf8');
        let fullText = '';
        let streamBuffer = '';
        let upstreamErrorBody = '';

        resUpstream.on('data', (chunk) => {
          if (resUpstream.statusCode >= 400) {
            upstreamErrorBody += typeof chunk === 'string' ? chunk : errDecoder.write(chunk);
            return;
          }

          if (isStreaming && isFirstChunk && !res.headersSent && !res.writableEnded) {
            isFirstChunk = false;
            res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
            res.setHeader('Transfer-Encoding', 'chunked');
            res.setHeader('Cache-Control', 'no-cache, no-transform');
            res.write(JSON.stringify({
              type: 'status',
              stage: 'drafting',
              label: 'Drafting mathematical solution...'
            }) + '\n');
          }

          const chunkText = typeof chunk === 'string' ? chunk : upstreamDecoder.write(chunk);
          streamBuffer += chunkText;
          const lines = streamBuffer.split('\n');
          streamBuffer = lines.pop();

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            try {
              const data = JSON.parse(trimmed);
              if (data.message && data.message.content) {
                fullText += data.message.content;
                if (typeof onDelta === 'function') {
                  try { onDelta(data.message.content); } catch (_) {}
                }
                if (isStreaming && !bufferTokens && !res.writableEnded) {
                  res.write(JSON.stringify({
                    type: 'token',
                    content: data.message.content
                  }) + '\n');
                }
              }
            } catch (e) {}
          }
        });

        resUpstream.on('end', () => {
          if (resUpstream.statusCode >= 400) {
            upstreamErrorBody += errDecoder.end();
            console.error(`[PYTHOS API] Upstream Ollama error: status=${resUpstream.statusCode}, model=${targetModel}, body=${sanitizeErrorDetail(upstreamErrorBody || streamBuffer || fullText)}`);
            const upErr = new Error(`Upstream provider returned status ${resUpstream.statusCode}: ${upstreamErrorBody || streamBuffer || fullText || 'No error details'}`);
            upErr.statusCode = resUpstream.statusCode;
            upErr.status = resUpstream.statusCode;
            upErr.body = upstreamErrorBody || streamBuffer || fullText;
            return reject(upErr);
          }
          const remaining = upstreamDecoder.end();
          if (remaining) {
            streamBuffer += remaining;
          }
          if (streamBuffer && streamBuffer.trim()) {
            try {
              const data = JSON.parse(streamBuffer.trim());
              if (data.message && data.message.content) {
                fullText += data.message.content;
                if (typeof onDelta === 'function') {
                  try { onDelta(data.message.content); } catch (_) {}
                }
                if (isStreaming && !bufferTokens && !res.writableEnded) {
                  res.write(JSON.stringify({
                    type: 'token',
                    content: data.message.content
                  }) + '\n');
                }
              }
            } catch (e) {}
          }
          if (quotaTracker) {
            quotaTracker.recordRequestUsage('ollama-text', {
              totalTokens: quotaTracker.estimateMessagesTokens(ollamaMessages, Math.ceil(fullText.length / 3.6)),
              latencyMs: Date.now() - callStart
            });
          }
          resolve({
            model: targetModel,
            content: fullText,
            provider: 'ollama-text'
          });
        });
      });

      const onAbort = () => {
        ollamaReq.destroy();
        const abortErr = new Error('Request aborted');
        abortErr.name = 'AbortError';
        reject(abortErr);
      };
      abortController.signal.addEventListener('abort', onAbort, { once: true });

      ollamaReq.on('timeout', () => {
        ollamaReq.destroy();
        reject(new Error('ETIMEDOUT'));
      });

      ollamaReq.on('error', (err) => {
        reject(err);
      });

      ollamaReq.write(payload);
      ollamaReq.end();
    });
  }

  return {
    discoverAvailableGroqModel,
    executeGroqTextCall,
    executeGeminiTextCall,
    executeOllamaTextCall
  };
}

module.exports = {
  createTextProviders
};
