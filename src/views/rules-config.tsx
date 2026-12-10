import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { summarizeFeedback } from "@/functions/core/feedback.ts";
import { AGENT_LABELS, type AgentId, type Severity } from "@/functions/core/types.ts";
import { fetchRules, type RuleDescriptor } from "@src/lib/api";
import {
  configToPayload,
  EMPTY_CONFIG,
  isDefaultConfig,
  normalizeConfig,
  setConfig,
  useReviewConfig,
  type ConfigDraft,
  type CustomRuleDraft,
} from "@src/lib/config-store";
import {
  clearFeedback,
  exportFeedback,
  useFeedback,
} from "@src/lib/feedback-store";
import {
  EMPTY_LLM,
  isLlmConfigured,
  setLlm,
  useLlm,
} from "@src/lib/llm-store";

const SEVERITY_LABEL: Record<Severity, string> = {
  blocking: "阻塞",
  suggestion: "建议",
  nit: "提示",
};

const CUSTOM_AGENTS: AgentId[] = ["style", "logic", "perf"];

function emptyCustomRule(index: number): CustomRuleDraft {
  return {
    id: `team-rule-${index}`,
    agent: "style",
    title: "",
    message: "",
    pattern: "",
    flags: "",
    severity: "suggestion",
    confidence: 0.7,
    category: "自定义",
    languages: ["javascript", "typescript"],
    evidence: "",
    skipTests: true,
  };
}

function ListField({
  label,
  hint,
  placeholder,
  values,
  onChange,
}: {
  label: string;
  hint: string;
  placeholder: string;
  values: string[];
  onChange: (next: string[]) => void;
}) {
  const [text, setText] = useState(values.join("\n"));
  const pushed = useRef(values.join("\n"));

  useEffect(() => {
    const joined = values.join("\n");
    if (joined !== pushed.current) {
      pushed.current = joined;
      setText(joined);
    }
  }, [values]);

  return (
    <div className="space-y-2">
      <Label>{label}</Label>
      <Textarea
        value={text}
        rows={4}
        spellCheck={false}
        placeholder={placeholder}
        className="font-mono text-xs leading-5"
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          const list = next.split("\n").map((item) => item.trim())
            .filter(Boolean);
          pushed.current = list.join("\n");
          onChange(list);
        }}
      />
      <p className="text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}

function RuleRow({
  rule,
  disabled,
  override,
  onToggle,
  onSeverity,
}: {
  rule: RuleDescriptor;
  disabled: boolean;
  override: Severity | undefined;
  onToggle: (enabled: boolean) => void;
  onSeverity: (value: Severity | undefined) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2">
      <Switch
        checked={!disabled}
        aria-label={`启用 ${rule.title}`}
        onCheckedChange={(checked) => onToggle(checked === true)}
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium">{rule.title}</span>
          <span className="font-mono text-xs text-muted-foreground">
            {rule.id}
          </span>
        </div>
        <div className="mt-0.5 text-xs text-muted-foreground">
          {rule.category} · {rule.languages.join(" / ")} · 默认置信度{" "}
          {rule.confidence.toFixed(2)}
        </div>
      </div>
      <NativeSelect
        size="sm"
        aria-label={`${rule.title} 严重度`}
        className="w-28"
        value={override ?? "default"}
        onChange={(event) => {
          const value = event.target.value;
          onSeverity(value === "default" ? undefined : (value as Severity));
        }}
      >
        <NativeSelectOption value="default">
          默认（{SEVERITY_LABEL[rule.severity]}）
        </NativeSelectOption>
        <NativeSelectOption value="blocking">阻塞</NativeSelectOption>
        <NativeSelectOption value="suggestion">建议</NativeSelectOption>
        <NativeSelectOption value="nit">提示</NativeSelectOption>
      </NativeSelect>
    </div>
  );
}

export function RulesConfig() {
  const config = useReviewConfig();
  const feedback = useFeedback();
  const llm = useLlm();
  const [rules, setRules] = useState<RuleDescriptor[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [jsonText, setJsonText] = useState("");
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [feedbackText, setFeedbackText] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchRules()
      .then((list) => {
        if (!cancelled) setRules(list);
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : "规则目录加载失败");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const grouped = useMemo(() => {
    const map = new Map<string, RuleDescriptor[]>();
    for (const rule of rules) {
      const list = map.get(rule.agent) ?? [];
      list.push(rule);
      map.set(rule.agent, list);
    }
    return Array.from(map.entries());
  }, [rules]);

  const severities = useMemo(() => {
    const map: Record<string, Severity> = {};
    for (const rule of rules) map[rule.id] = rule.severity;
    return map;
  }, [rules]);

  const suggestion = useMemo(
    () =>
      summarizeFeedback(
        feedback.map((record) => ({
          ruleId: record.ruleId,
          verdict: record.verdict,
        })),
        severities,
      ),
    [feedback, severities],
  );

  const disabled = new Set(config.disabledRules);
  const activeCount = rules.filter((rule) => !disabled.has(rule.id)).length;

  function update(patch: Partial<ConfigDraft>) {
    setConfig({ ...config, ...patch });
    setNotice(null);
  }

  function updateLlm(patch: Partial<typeof llm>) {
    setLlm({ ...llm, ...patch });
    setNotice(null);
  }

  function toggleRule(ruleId: string, enabled: boolean) {
    const next = enabled
      ? config.disabledRules.filter((id) => id !== ruleId)
      : Array.from(new Set([...config.disabledRules, ruleId]));
    update({ disabledRules: next });
  }

  function setSeverity(ruleId: string, value: Severity | undefined) {
    const next = { ...config.severityOverrides };
    if (value) next[ruleId] = value;
    else delete next[ruleId];
    update({ severityOverrides: next });
  }

  function updateCustomRule(index: number, patch: Partial<CustomRuleDraft>) {
    update({
      customRules: config.customRules.map((rule, position) =>
        position === index ? { ...rule, ...patch } : rule
      ),
    });
  }

  function applySuggestion() {
    update({
      disabledRules: Array.from(
        new Set([
          ...config.disabledRules,
          ...suggestion.config.disabledRules,
        ]),
      ),
      severityOverrides: {
        ...config.severityOverrides,
        ...suggestion.config.severityOverrides,
      },
    });
    setNotice("已把反馈建议写入配置，实时评审会立即生效。");
  }

  function exportJson() {
    setJsonError(null);
    setJsonText(JSON.stringify(configToPayload(config), null, 2));
  }

  function importJson() {
    try {
      const next = normalizeConfig(JSON.parse(jsonText));
      setConfig(next);
      setJsonError(null);
      setNotice("已从 JSON 导入配置。");
    } catch (cause) {
      setJsonError(cause instanceof Error ? cause.message : "JSON 解析失败");
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>团队规则配置</CardTitle>
          <CardDescription>
            配置保存在浏览器本地，实时评审会把它一起发给边缘函数；CLI 与 PR
            机器人读取仓库里的 <code className="font-mono">.reviewlens.json</code>，
            两者字段完全一致。
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3 text-sm">
          <span className="rounded-full border px-2.5 py-1 text-xs text-muted-foreground">
            启用规则 {activeCount} / {rules.length}
          </span>
          <span className="rounded-full border px-2.5 py-1 text-xs text-muted-foreground">
            自定义规则 {config.customRules.length}
          </span>
          <span className="rounded-full border px-2.5 py-1 text-xs text-muted-foreground">
            {isDefaultConfig(config) ? "当前等价于默认配置" : "已偏离默认配置"}
          </span>
          <Button
            variant="outline"
            size="sm"
            className="ml-auto"
            onClick={() => {
              setConfig({ ...EMPTY_CONFIG });
              setNotice("已恢复默认配置。");
            }}
          >
            恢复默认
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>语义模型（自带 API Key）</CardTitle>
          <CardDescription>
            填写后，实时评审会额外调用一次你配置的 OpenAI 兼容
            <code className="font-mono"> /chat/completions</code>。密钥只存在这台浏览器，
            随评审请求发给边缘函数，只用于这一次转发，不写日志、不回显。留空则完全走确定性规则，
            22 条规则、规则配置与反馈统计都不受影响。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label className="text-xs">Base URL（https 公网地址）</Label>
              <Input
                value={llm.baseUrl}
                aria-label="模型 Base URL"
                placeholder="https://api.openai.com/v1"
                className="font-mono text-xs"
                onChange={(event) => updateLlm({ baseUrl: event.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">API Key</Label>
              <Input
                type="password"
                value={llm.apiKey}
                aria-label="模型 API Key"
                placeholder="sk-..."
                className="font-mono text-xs"
                onChange={(event) => updateLlm({ apiKey: event.target.value })}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <Label className="text-xs">模型（可选，默认 gpt-4o-mini）</Label>
              <Input
                value={llm.model}
                aria-label="模型名称"
                placeholder="gpt-4o-mini"
                className="w-56 font-mono text-xs"
                onChange={(event) => updateLlm({ model: event.target.value })}
              />
            </div>
            <span className="rounded-full border px-2.5 py-1 text-xs text-muted-foreground">
              {isLlmConfigured(llm) ? "已配置，下一次评审生效" : "未配置：仅确定性规则"}
            </span>
            <Button
              variant="outline"
              size="sm"
              className="ml-auto"
              disabled={
                llm.baseUrl === "" && llm.apiKey === "" && llm.model === ""
              }
              onClick={() => {
                setLlm({ ...EMPTY_LLM });
                setNotice("已清除模型配置。");
              }}
            >
              清除
            </Button>
          </div>

          <p className="text-xs text-muted-foreground">
            只接受 https 公网地址，本机与内网地址会被拒绝，避免把边缘函数当成内网探测代理。
            模型意见固定为建议级、置信度 0.6、最多 4 条，模型失败也不影响规则结果。
          </p>
        </CardContent>
      </Card>

      {notice ? (
        <Alert>
          <AlertTitle>配置已更新</AlertTitle>
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      ) : null}
      {error ? (
        <Alert variant="destructive">
          <AlertTitle>规则目录加载失败</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>规则开关与严重度</CardTitle>
          <CardDescription>
            关闭的规则不会产出意见；严重度覆盖会同时作用于汇总闸门与摘要统计。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {loading ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner />
              正在读取规则目录…
            </div>
          ) : null}

          {grouped.map(([agent, list]) => (
            <section key={agent} className="space-y-2">
              <h3 className="text-sm font-semibold">
                {AGENT_LABELS[agent as AgentId] ?? agent}（{list.length}）
              </h3>
              <div className="space-y-2">
                {list.map((rule) => (
                  <RuleRow
                    key={rule.id}
                    rule={rule}
                    disabled={disabled.has(rule.id)}
                    override={config.severityOverrides[rule.id]}
                    onToggle={(enabled) => toggleRule(rule.id, enabled)}
                    onSeverity={(value) => setSeverity(rule.id, value)}
                  />
                ))}
              </div>
            </section>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>自定义规则</CardTitle>
          <CardDescription>
            正则只会在去掉字符串与注释的代码上匹配；含嵌套量词的表达式会被拒绝。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {config.customRules.length === 0 ? (
            <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
              还没有自定义规则。常见用法：禁止直接调用内部 SDK、禁止在业务层出现
              <code className="font-mono"> any</code>、强制使用统一的日志封装。
            </p>
          ) : null}

          {config.customRules.map((rule, index) => (
            <div key={index} className="space-y-3 rounded-lg border p-3">
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  value={rule.id}
                  aria-label="规则 ID"
                  placeholder="no-internal-sdk"
                  className="w-48 font-mono text-xs"
                  onChange={(event) =>
                    updateCustomRule(index, { id: event.target.value })}
                />
                <NativeSelect
                  size="sm"
                  aria-label="责任 Agent"
                  value={rule.agent}
                  onChange={(event) =>
                    updateCustomRule(index, {
                      agent: event.target.value as AgentId,
                    })}
                >
                  {CUSTOM_AGENTS.map((agent) => (
                    <NativeSelectOption key={agent} value={agent}>
                      {AGENT_LABELS[agent]}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <NativeSelect
                  size="sm"
                  aria-label="严重度"
                  value={rule.severity}
                  onChange={(event) =>
                    updateCustomRule(index, {
                      severity: event.target.value as Severity,
                    })}
                >
                  <NativeSelectOption value="blocking">阻塞</NativeSelectOption>
                  <NativeSelectOption value="suggestion">建议</NativeSelectOption>
                  <NativeSelectOption value="nit">提示</NativeSelectOption>
                </NativeSelect>
                <Button
                  variant="ghost"
                  size="xs"
                  className="ml-auto"
                  onClick={() =>
                    update({
                      customRules: config.customRules.filter(
                        (_, position) => position !== index,
                      ),
                    })}
                >
                  删除
                </Button>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label className="text-xs">标题</Label>
                  <Input
                    value={rule.title}
                    placeholder="禁止直接调用内部 SDK"
                    onChange={(event) =>
                      updateCustomRule(index, { title: event.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">正则（可选 flags：i m s u）</Label>
                  <div className="flex gap-2">
                    <Input
                      value={rule.pattern}
                      placeholder="legacyClient\\("
                      className="font-mono text-xs"
                      onChange={(event) =>
                        updateCustomRule(index, { pattern: event.target.value })}
                    />
                    <Input
                      value={rule.flags}
                      placeholder="i"
                      className="w-16 font-mono text-xs"
                      onChange={(event) =>
                        updateCustomRule(index, { flags: event.target.value })}
                    />
                  </div>
                </div>
              </div>

              <div className="space-y-1">
                <Label className="text-xs">意见正文</Label>
                <Textarea
                  value={rule.message}
                  rows={2}
                  placeholder="请改用 @acme/sdk 提供的 client，避免绕过鉴权与重试。"
                  onChange={(event) =>
                    updateCustomRule(index, { message: event.target.value })}
                />
              </div>

              <div className="flex flex-wrap items-center gap-4">
                <div className="flex items-center gap-2">
                  <Label className="text-xs">置信度</Label>
                  <Input
                    type="number"
                    min={0}
                    max={1}
                    step={0.05}
                    value={rule.confidence}
                    className="w-20"
                    onChange={(event) =>
                      updateCustomRule(index, {
                        confidence: Number(event.target.value),
                      })}
                  />
                </div>
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Checkbox
                    checked={rule.skipTests}
                    onCheckedChange={(checked) =>
                      updateCustomRule(index, { skipTests: checked === true })}
                  />
                  测试文件跳过
                </label>
              </div>
            </div>
          ))}

          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              update({
                customRules: [
                  ...config.customRules,
                  emptyCustomRule(config.customRules.length + 1),
                ],
              })}
          >
            添加自定义规则
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>预算与忽略</CardTitle>
          <CardDescription>
            预算控制一次评审最多发布多少条意见；忽略项决定哪些文件与注释标记不参与评审。
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5 lg:grid-cols-2">
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <Label className="text-xs">行级意见上限</Label>
                <Input
                  type="number"
                  min={0}
                  max={50}
                  value={config.maxInline ?? ""}
                  placeholder="不限"
                  onChange={(event) =>
                    update({
                      maxInline: event.target.value === ""
                        ? null
                        : Number(event.target.value),
                    })}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">提示（nit）上限</Label>
                <Input
                  type="number"
                  min={0}
                  max={20}
                  value={config.maxNits ?? ""}
                  placeholder="不限"
                  onChange={(event) =>
                    update({
                      maxNits: event.target.value === ""
                        ? null
                        : Number(event.target.value),
                    })}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">最低置信度</Label>
                <Input
                  type="number"
                  min={0}
                  max={1}
                  step={0.05}
                  value={config.minConfidence}
                  onChange={(event) =>
                    update({ minConfidence: Number(event.target.value) })}
                />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              低于最低置信度的意见会被反方复核丢弃，默认 0.5。
            </p>
          </div>

          <div className="space-y-4">
            <ListField
              label="忽略路径（每行一个 glob）"
              hint="支持 ** 与 *，例如 src/generated/** 或 **/*.d.ts。"
              placeholder={"src/generated/**\n**/*.d.ts"}
              values={config.ignorePaths}
              onChange={(next) => update({ ignorePaths: next })}
            />
            <ListField
              label="忽略注释标记（每行一个）"
              hint="行内出现 // <标记> 时，该行意见会被抑制。默认已内置 reviewlens-ignore 与 rl-ignore。"
              placeholder={"reviewlens-ignore\nteam-ok"}
              values={config.ignoreTokens}
              onChange={(next) => update({ ignoreTokens: next })}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>人工反馈与规则调优</CardTitle>
          <CardDescription>
            在「实时评审」的结果卡片上标记「有用 / 误报」，这里会按规则统计精确率，
            并给出关闭或降级建议。反馈只存在浏览器本地。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {suggestion.stats.length === 0 ? (
            <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
              还没有反馈。先跑一次实时评审，在意见卡片上点「有用」或「误报」。
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>规则</TableHead>
                  <TableHead className="text-right">有用</TableHead>
                  <TableHead className="text-right">误报</TableHead>
                  <TableHead className="text-right">精确率</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {suggestion.stats.map((stat) => (
                  <TableRow key={stat.ruleId}>
                    <TableCell className="font-mono text-xs">
                      {stat.ruleId}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {stat.helpful}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {stat.falsePositive}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {(stat.precision * 100).toFixed(1)}%
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}

          <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            {suggestion.notes.map((note) => <li key={note}>{note}</li>)}
          </ul>

          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={
                suggestion.config.disabledRules.length === 0 &&
                Object.keys(suggestion.config.severityOverrides).length === 0
              }
              onClick={applySuggestion}
            >
              应用建议到配置
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={feedback.length === 0}
              onClick={() =>
                setFeedbackText(JSON.stringify(exportFeedback(), null, 2))}
            >
              导出反馈 JSON
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={feedback.length === 0}
              onClick={() => {
                clearFeedback();
                setFeedbackText("");
              }}
            >
              清空反馈
            </Button>
          </div>

          {feedbackText ? (
            <Textarea
              readOnly
              value={feedbackText}
              rows={6}
              className="font-mono text-xs"
            />
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>导入 / 导出</CardTitle>
          <CardDescription>
            导出的 JSON 可以直接保存为仓库里的 <code className="font-mono">.reviewlens.json</code>，
            供 CLI 与 PR 机器人使用。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <Textarea
            value={jsonText}
            rows={10}
            spellCheck={false}
            placeholder='点击「导出当前配置」生成 JSON，或粘贴已有配置后点击「从文本导入」'
            className="font-mono text-xs leading-5"
            onChange={(event) => setJsonText(event.target.value)}
          />
          {jsonError ? (
            <p className="text-xs text-destructive">{jsonError}</p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={exportJson}>
              导出当前配置
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={jsonText.trim() === ""}
              onClick={importJson}
            >
              从文本导入
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
