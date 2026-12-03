"use client";

import { ArrowUpRight, CircleCheck, CircleAlert, Image, KeyRound, LoaderCircle, PlugZap, Server, Type } from "lucide-react";
import { useEffect, useState } from "react";
import { api, errorMessage } from "@/lib/client-api";
import type { AiConfig, ConnectionCheck } from "@/lib/contracts";
import { ModeBadge } from "./shell";

function providerLabel(provider: string) {
  if (provider === "deepseek") return "DeepSeek";
  if (provider === "openai") return "OpenAI";
  return provider;
}

export function SettingsView() {
  const [config, setConfig] = useState<AiConfig>();
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [connection, setConnection] = useState<ConnectionCheck>();
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    api<AiConfig>("/api/health/ai", { signal: controller.signal })
      .then(setConfig)
      .catch((failure: unknown) => { if (!controller.signal.aborted) setError(errorMessage(failure, "无法读取模型配置。")); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);

  async function check() {
    setChecking(true);
    setConnection(undefined);
    setError("");
    try {
      const response = await api<ConnectionCheck>("/api/health/ai", { method: "POST" });
      setConnection(response);
      setConfig(response);
    } catch (failure) {
      setError(errorMessage(failure, "测试失败，请检查服务端配置后重试。"));
    } finally {
      setChecking(false);
    }
  }

  const prefix = config?.provider === "openai" ? "OPENAI" : "DEEPSEEK";
  const models = [
    { label: "文本生成模型", value: config?.model, variable: `${prefix}_MODEL`, Icon: Type },
    { label: "图片理解模型", value: config?.visionModel, variable: `${prefix}_VISION_MODEL`, Icon: Image },
  ];

  return <>
    <header className="page-heading"><div><h1>模型设置</h1><p>查看 AI 服务配置并测试服务连接。</p></div></header>
    <div className="settings-grid">
      <section className="panel settings-panel" aria-labelledby="service-title">
        <div className="panel-heading"><span className="panel-icon"><Server size={18} strokeWidth={1.65} /></span>
          <h2 id="service-title">当前 AI 服务</h2><div className="heading-action"><ModeBadge mode={config?.mode} /></div></div>
        <div className="settings-content">
          {loading ? <p className="history-loading" role="status"><LoaderCircle className="spin" size={16} />正在读取模型配置</p> :
            <dl className="settings-rows">
              <div><dt>服务提供商</dt><dd>{config ? providerLabel(config.provider) : "—"}</dd></div>
              <div><dt>API Key</dt><dd>{config?.keyConfigured ? "已配置" : "未配置"}</dd></div>
              {models.map(({ label, value, variable, Icon }) => <div key={variable}>
                <dt><Icon size={16} strokeWidth={1.7} />{label}</dt>
                <dd>{value ? <code>{value}</code> : "未设置"}</dd>
              </div>)}
            </dl>}
          {config?.issue && <p className="settings-status"><CircleAlert size={16} />{config.issue}</p>}
          <div className="connection-actions">
            <button type="button" className="primary-button" onClick={() => void check()} disabled={loading || checking || !config}>
              {checking ? <LoaderCircle className="spin" size={17} /> : <PlugZap size={17} />} {checking ? "正在测试…" : "测试连接"}</button>
          </div>
          {connection && <p className={`settings-status ${connection.connected ? "connection-ok" : ""}`} role="status">
            {connection.connected ? <CircleCheck size={17} /> : <CircleAlert size={17} />}{connection.message}
          </p>}
          {error && <p className="form-error" role="alert"><CircleAlert size={17} />{error}</p>}
        </div>
      </section>
      <section className="panel settings-panel" aria-labelledby="configuration-title">
        <div className="panel-heading"><span className="panel-icon"><KeyRound size={19} strokeWidth={1.65} /></span>
          <h2 id="configuration-title">如何配置</h2></div>
        <div className="settings-content configuration-guide">
          <ol>
            <li>在项目根目录将 <code>.env.example</code> 复制为 <code>.env.local</code>。</li>
            <li>选择 <code>AI_PROVIDER</code>，填写对应的服务端 API Key 和模型 ID。</li>
            <li>重启应用，返回此页测试连接。</li>
          </ol>
          <div className="config-code"><code>AI_PROVIDER={config?.provider === "openai" ? "openai" : "deepseek"}<br />
            {prefix}_API_KEY=…<br />{prefix}_MODEL=…<br />{prefix}_VISION_MODEL=…</code></div>
          <p>演示模式可用 <code>AI_MOCK_ENABLED=1</code> 显式启用。配置 API Key 后，应用使用真实接口。</p>
          <p>ChatGPT Plus 订阅与 OpenAI API 账单独立。</p>
          <div className="settings-links">
            <a href="https://api-docs.deepseek.com/quick_start/pricing/" target="_blank" rel="noreferrer">DeepSeek 模型与价格 <ArrowUpRight size={14} /></a>
            <a href="https://developers.openai.com/api/docs/models" target="_blank" rel="noreferrer">OpenAI 模型 <ArrowUpRight size={14} /></a>
          </div>
        </div>
      </section>
    </div>
  </>;
}
