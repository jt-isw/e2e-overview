const els = {
  runUrl: document.getElementById("runUrl"),
  baselineRunUrl: document.getElementById("baselineRunUrl"),
  pat: document.getElementById("pat"),
  stepName: document.getElementById("stepName"),
  artifactStepName: document.getElementById("artifactStepName"),
  maxJobs: document.getElementById("maxJobs"),
  errorPattern: document.getElementById("errorPattern"),
  stepMatchContains: document.getElementById("stepMatchContains"),
  stepCaseSensitive: document.getElementById("stepCaseSensitive"),
  allowFailedStepInNonFailedJob: document.getElementById("allowFailedStepInNonFailedJob"),
  dryRun: document.getElementById("dryRun"),
  debugEnabled: document.getElementById("debugEnabled"),
  debugApi: document.getElementById("debugApi"),
  debugPagination: document.getElementById("debugPagination"),
  debugStepParsing: document.getElementById("debugStepParsing"),
  debugRegex: document.getElementById("debugRegex"),
  debugStoreRaw: document.getElementById("debugStoreRaw"),
  debugFallbackToWholeLog: document.getElementById("debugFallbackToWholeLog"),
  analyzeBtn: document.getElementById("analyzeBtn"),
  clearBtn: document.getElementById("clearBtn"),
  statusLine: document.getElementById("statusLine"),
  summary: document.getElementById("summary"),
  results: document.getElementById("results"),
  debugOutput: document.getElementById("debugOutput"),
  copyDebugBtn: document.getElementById("copyDebugBtn"),
  clearDebugBtn: document.getElementById("clearDebugBtn")
};

const state = {
  debugLines: [],
  running: false,
  lastAnalyzedRun: null
};

const STORAGE_KEYS = {
  workflowUrl: "seleniumLens.workflowUrl",
  baselineWorkflowUrl: "seleniumLens.baselineWorkflowUrl",
  pat: "seleniumLens.pat"
};

const AUTO_GROUP_SETTINGS = {
  similarityThreshold: 0.86,
  maxVariantsToShow: 8
};

function setStatus(text) {
  els.statusLine.textContent = text;
}

function clearUI() {
  els.summary.innerHTML = "";
  els.results.innerHTML = "";
  setStatus("Idle.");
}

function restorePersistedInputs() {
  try {
    const storedRunUrl = sessionStorage.getItem(STORAGE_KEYS.workflowUrl);
    if (storedRunUrl) {
      els.runUrl.value = storedRunUrl;
    }
  } catch (err) {
    debugLog("WARN", "Unable to restore workflow URL from sessionStorage", { message: err.message });
  }

  try {
    const storedBaselineRunUrl = sessionStorage.getItem(STORAGE_KEYS.baselineWorkflowUrl);
    if (storedBaselineRunUrl) {
      els.baselineRunUrl.value = storedBaselineRunUrl;
    }
  } catch (err) {
    debugLog("WARN", "Unable to restore baseline workflow URL from sessionStorage", { message: err.message });
  }

  try {
    const storedPat = localStorage.getItem(STORAGE_KEYS.pat);
    if (storedPat) {
      els.pat.value = storedPat;
    }
  } catch (err) {
    debugLog("WARN", "Unable to restore PAT from localStorage", { message: err.message });
  }
}

function wireInputPersistence() {
  els.runUrl.addEventListener("input", () => {
    try {
      sessionStorage.setItem(STORAGE_KEYS.workflowUrl, els.runUrl.value);
    } catch (err) {
      debugLog("WARN", "Unable to save workflow URL to sessionStorage", { message: err.message });
    }
  });

  els.baselineRunUrl.addEventListener("input", () => {
    try {
      sessionStorage.setItem(STORAGE_KEYS.baselineWorkflowUrl, els.baselineRunUrl.value);
    } catch (err) {
      debugLog("WARN", "Unable to save baseline workflow URL to sessionStorage", { message: err.message });
    }
  });

  els.pat.addEventListener("input", () => {
    try {
      localStorage.setItem(STORAGE_KEYS.pat, els.pat.value);
    } catch (err) {
      debugLog("WARN", "Unable to save PAT to localStorage", { message: err.message });
    }
  });
}

function debugEnabled() {
  return Boolean(els.debugEnabled.checked);
}

function debugLog(type, message, obj) {
  if (!debugEnabled()) {
    return;
  }
  const ts = new Date().toISOString();
  let line = `[${ts}] [${type}] ${message}`;
  if (obj !== undefined) {
    try {
      line += ` ${JSON.stringify(obj)}`;
    } catch {
      line += " [unserializable object]";
    }
  }
  state.debugLines.push(line);
  if (state.debugLines.length > 5000) {
    state.debugLines.splice(0, state.debugLines.length - 5000);
  }
  els.debugOutput.value = state.debugLines.join("\n");
  els.debugOutput.scrollTop = els.debugOutput.scrollHeight;
}

function parseRunUrl(input) {
  let url;
  try {
    url = new URL(input.trim());
  } catch {
    throw new Error("Invalid run URL.");
  }

  const ghMatch = url.pathname.match(/^\/([^/]+)\/([^/]+)\/actions\/runs\/(\d+)/i);
  if (ghMatch) {
    return {
      owner: ghMatch[1],
      repo: ghMatch[2],
      runId: ghMatch[3]
    };
  }

  const apiMatch = url.pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/actions\/runs\/(\d+)/i);
  if (apiMatch) {
    return {
      owner: apiMatch[1],
      repo: apiMatch[2],
      runId: apiMatch[3]
    };
  }

  throw new Error("URL must be a GitHub workflow run URL like /owner/repo/actions/runs/<id>.");
}

function buildHeaders(token) {
  return {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "X-GitHub-Api-Version": "2022-11-28"
  };
}

async function apiFetchJson(path, token, options = {}) {
  const url = `https://api.github.com${path}`;
  if (els.debugApi.checked) {
    debugLog("API", "Request", { url });
  }

  const res = await fetch(url, {
    ...options,
    headers: {
      ...buildHeaders(token),
      ...(options.headers || {})
    }
  });

  const remaining = res.headers.get("x-ratelimit-remaining");
  const reset = res.headers.get("x-ratelimit-reset");
  if (els.debugApi.checked) {
    debugLog("API", "Response", {
      url,
      status: res.status,
      remaining,
      reset
    });
  }

  if (!res.ok) {
    let details = "";
    try {
      details = await res.text();
    } catch {
      details = "";
    }
    throw new Error(`GitHub API error ${res.status} at ${path}. ${details.slice(0, 700)}`);
  }

  return res.json();
}

async function listAllJobs(owner, repo, runId, token) {
  const jobs = [];
  let page = 1;

  while (true) {
    const data = await apiFetchJson(
      `/repos/${owner}/${repo}/actions/runs/${runId}/jobs?per_page=100&page=${page}`,
      token
    );

    const pageJobs = data.jobs || [];
    jobs.push(...pageJobs);

    if (els.debugPagination.checked) {
      debugLog("PAGINATION", "Fetched jobs page", {
        page,
        pageCount: pageJobs.length,
        totalAccumulated: jobs.length,
        totalCountHint: data.total_count
      });
    }

    if (pageJobs.length < 100) {
      break;
    }
    page += 1;
  }

  return jobs;
}

function normalizeText(text) {
  return text.replace(/\s+/g, " ").trim();
}

function pickStep(job, stepName, options) {
  const steps = Array.isArray(job.steps) ? job.steps : [];
  const needle = options.caseSensitive ? stepName : stepName.toLowerCase();

  for (const step of steps) {
    const stepNameCandidate = String(step.name || "");
    const hay = options.caseSensitive ? stepNameCandidate : stepNameCandidate.toLowerCase();

    const nameMatch = options.containsMatch ? hay.includes(needle) : hay === needle;
    if (nameMatch) {
      return step;
    }
  }

  return null;
}

function splitLines(text) {
  return text.split(/\r?\n/);
}

function extractStepLog(rawText, stepName, options) {
  const lines = splitLines(rawText);
  const cmpStep = options.caseSensitive ? stepName : stepName.toLowerCase();

  const matchLine = (line) => {
    const target = options.caseSensitive ? line : line.toLowerCase();
    if (options.containsMatch) {
      return target.includes(cmpStep);
    }
    return target.includes(`run ${cmpStep}`) || target.trim() === cmpStep;
  };

  let start = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (matchLine(lines[i])) {
      start = i;
      break;
    }
  }

  if (start === -1) {
    if (options.fallbackToWholeLog) {
      return {
        usedWholeLog: true,
        text: rawText,
        start,
        end: lines.length - 1
      };
    }
    return {
      usedWholeLog: false,
      text: "",
      start,
      end: -1
    };
  }

  let end = lines.length - 1;
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.includes("##[endgroup]")) {
      end = i;
      break;
    }
    if (i - start > 6000) {
      end = i;
      break;
    }
  }

  return {
    usedWholeLog: false,
    text: lines.slice(start, end + 1).join("\n"),
    start,
    end
  };
}

function collectErrors(logText, regexSource, caseSensitive) {
  const flags = `gm${caseSensitive ? "" : "i"}`;
  let regex;

  try {
    regex = new RegExp(regexSource, flags);
  } catch (err) {
    throw new Error(`Invalid regex pattern: ${err.message}`);
  }

  const found = [];
  let match;
  let guard = 0;
  while ((match = regex.exec(logText)) !== null) {
    const value = normalizeText(match[0]);
    if (value) {
      found.push(value);
    }
    guard += 1;
    if (guard > 5000) {
      break;
    }

    if (match.index === regex.lastIndex) {
      regex.lastIndex += 1;
    }
  }

  if (found.length === 0) {
    const fallback = [];
    for (const line of splitLines(logText)) {
      if (/(TypeError|ReferenceError|SyntaxError|RangeError|URIError|EvalError|Error:)\s?/i.test(line)) {
        const normalized = normalizeText(line);
        if (!isIgnorableError(normalized)) {
          fallback.push(normalized);
        }
      }
    }
    return [...new Set(fallback)];
  }

  return [...new Set(found.filter((value) => !isIgnorableError(value)))];
}

function isIgnorableError(text) {
  const normalized = normalizeText(text).toLowerCase();

  // Remove generic, non-actionable pseudo-errors that pollute grouping.
  if (normalized === "fail_on_error: true" || normalized === "fail_on_error:true") {
    return true;
  }

  return false;
}

function normalizeErrorTemplate(text) {
  let out = normalizeText(text);

  // Normalize common dynamic fields first.
  out = out.replace(/https?:\/\/\S+/gi, "<URL>");
  out = out.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi, "<UUID>");
  out = out.replace(/\b[0-9a-f]{7,64}\b/gi, "<HEX>");
  out = out.replace(/\b\d{2,}\b/g, "<NUM>");
  out = out.replace(/([A-Za-z]:\\|\/)[^\s]+/g, "<PATH>");
  out = out.replace(/\b[a-zA-Z_][a-zA-Z0-9_]{8,}\b/g, (token) => classifyVariableToken(token));

  // Normalize quoted dynamic content while preserving statement shape.
  out = out.replace(/"[^"\n\r]{3,}"/g, "\"<STR>\"");
  out = out.replace(/'[^'\n\r]{3,}'/g, "'<STR>'");

  return normalizeText(out).toLowerCase();
}

function classifyVariableToken(token) {
  if (/^[a-z_]+$/.test(token)) {
    return token;
  }

  if (/\d/.test(token) && /[a-z]/i.test(token)) {
    return "<ID>";
  }

  if (token.includes("_") && /[A-Z]/.test(token)) {
    return "<TOKEN>";
  }

  if (/^[A-Z0-9_]{8,}$/.test(token)) {
    return "<TOKEN>";
  }

  if (/^[a-z]{1,3}_[a-zA-Z0-9_]+$/.test(token)) {
    return "<TOKEN>";
  }

  return token;
}

function templateTokenSet(template) {
  return new Set(
    template
      .split(/[^a-z0-9<>]+/i)
      .map((x) => x.trim())
      .filter(Boolean)
  );
}

function jaccardSimilarity(setA, setB) {
  if (setA.size === 0 && setB.size === 0) {
    return 1;
  }
  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) {
      intersection += 1;
    }
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function errorTypeHue(type) {
  let h = 0;
  for (let i = 0; i < type.length; i++) {
    h = (h * 31 + type.charCodeAt(i)) & 0xffff;
  }
  return h % 360;
}

function highlightErrorType(text) {
  const str = String(text);
  const match = str.match(/^(\w*error)(?=:)/i);
  if (!match) return escapeHtml(str);
  const type = match[1];
  const bg = `hsl(${errorTypeHue(type.toLowerCase())},65%,80%)`;
  return `<span class="error-type-badge" style="background:${bg}">${escapeHtml(type)}</span>${escapeHtml(str.slice(type.length))}`;
}

function renderHighlightedSnippet(snippet, matchedErrors) {
  let html = escapeHtml(snippet || "");
  const uniqueMatches = Array.from(new Set((matchedErrors || []).filter(Boolean)));
  uniqueMatches.sort((a, b) => b.length - a.length);

  for (const match of uniqueMatches) {
    const escapedMatch = escapeHtml(match);
    if (!escapedMatch) {
      continue;
    }
    const pattern = new RegExp(escapeRegExp(escapedMatch), "g");
    html = html.replace(pattern, `<mark class="hl-match">${escapedMatch}</mark>`);
  }

  return html;
}

function groupErrorOccurrences(occurrences) {
  const groups = [];

  for (const occurrence of occurrences) {
    const template = normalizeErrorTemplate(occurrence.rawError);
    const tokenSet = templateTokenSet(template);
    const prefix = template.slice(0, 35);

    let selected = groups.find((g) => g.template === template);

    if (!selected) {
      let best = null;
      for (const candidate of groups) {
        // Prefix gating avoids over-merging different error families.
        if (candidate.prefix !== prefix) {
          continue;
        }
        const score = jaccardSimilarity(tokenSet, candidate.tokenSet);
        if (score >= AUTO_GROUP_SETTINGS.similarityThreshold && (!best || score > best.score)) {
          best = { score, group: candidate };
        }
      }
      if (best) {
        selected = best.group;
      }
    }

    if (!selected) {
      selected = {
        template,
        prefix,
        tokenSet,
        totalHits: 0,
        jobsById: new Map(),
        jobErrorsById: new Map(),
        variants: new Map()
      };
      groups.push(selected);
    }

    selected.totalHits += 1;
    if (!selected.jobsById.has(occurrence.job.id)) {
      selected.jobsById.set(occurrence.job.id, occurrence.job);
    }
    if (!selected.jobErrorsById.has(occurrence.job.id)) {
      selected.jobErrorsById.set(occurrence.job.id, new Set());
    }
    selected.jobErrorsById.get(occurrence.job.id).add(occurrence.rawError);
    selected.variants.set(occurrence.rawError, (selected.variants.get(occurrence.rawError) || 0) + 1);
  }

  const out = new Map();
  for (const g of groups) {
    const variantEntries = Array.from(g.variants.entries()).sort((a, b) => b[1] - a[1]);
    const representative = variantEntries[0]?.[0] || g.template;
    out.set(g.template, {
      representative,
      totalHits: g.totalHits,
      jobs: Array.from(g.jobsById.values()).map((job) => ({
        ...job,
        matchedErrors: Array.from(g.jobErrorsById.get(job.id) || [])
      })),
      variants: variantEntries
    });
  }

  return out;
}

async function fetchJobLogText(owner, repo, jobId, token) {
  const url = `https://api.github.com/repos/${owner}/${repo}/actions/jobs/${jobId}/logs`;
  if (els.debugApi.checked) {
    debugLog("API", "Downloading job logs", { jobId, url });
  }

  const res = await fetch(url, {
    headers: buildHeaders(token),
    redirect: "follow"
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Unable to download logs for job ${jobId}. Status ${res.status}. ${text.slice(0, 700)}`);
  }

  const zipBuffer = await res.arrayBuffer();
  const bytes = new Uint8Array(zipBuffer);
  const contentType = (res.headers.get("content-type") || "").toLowerCase();

  if (els.debugApi.checked) {
    debugLog("API", "Log payload metadata", {
      jobId,
      finalUrl: res.url,
      contentType,
      byteLength: bytes.length,
      signature: Array.from(bytes.slice(0, 4))
    });
  }

  if (isZipPayload(bytes)) {
    const zip = await JSZip.loadAsync(zipBuffer);
    const files = Object.values(zip.files).filter((entry) => !entry.dir);

    const chunks = [];
    for (const entry of files) {
      const fileText = await entry.async("text");
      chunks.push(`\n\n===== ${entry.name} =====\n${fileText}`);
    }

    return chunks.join("\n");
  }

  if (isGzipPayload(bytes)) {
    const ungzipped = await gunzipBytes(bytes);
    return bytesToText(ungzipped);
  }

  // Some GitHub log URLs return plain text directly instead of ZIP.
  return bytesToText(bytes);
}

function isZipPayload(bytes) {
  if (bytes.length < 4) {
    return false;
  }
  // PK\x03\x04 (local), PK\x05\x06 (empty archive), PK\x07\x08 (spanned)
  return bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07);
}

function isGzipPayload(bytes) {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

function bytesToText(bytes) {
  const decoder = new TextDecoder("utf-8", { fatal: false });
  return decoder.decode(bytes);
}

async function gunzipBytes(bytes) {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("Received GZIP logs, but this browser does not support DecompressionStream.");
  }

  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  const decompressed = await new Response(stream).arrayBuffer();
  return new Uint8Array(decompressed);
}

function metric(label, value) {
  const el = document.createElement("div");
  el.className = "metric";
  el.innerHTML = `<div class="label">${label}</div><div class="value">${value}</div>`;
  return el;
}

function renderSummary(data) {
  els.summary.innerHTML = "";
  const metrics = [
    metric("All Jobs", data.totalJobs),
    metric("Candidate Jobs", data.candidateJobs),
    metric("Processed Jobs", data.processedJobs),
    metric("Unique Errors", data.uniqueErrors),
    metric("Total Error Hits", data.totalHits)
  ];

  if (data.baselineUsed) {
    metrics.push(metric("Excluded By Baseline", data.excludedByBaseline || 0));
  }

  els.summary.append(...metrics);

  const tagWrap = document.createElement("div");
  tagWrap.className = "metric metric-tags";
  const tagLabel = document.createElement("div");
  tagLabel.className = "label";
  tagLabel.textContent = "Errors By Tag";
  const tagValue = document.createElement("div");
  tagValue.className = "value tags-value";

  const tagEntries = Array.from((data.errorsByTag || new Map()).entries()).sort((a, b) => b[1] - a[1]);
  if (tagEntries.length === 0) {
    tagValue.textContent = "None";
  } else {
    tagValue.textContent = tagEntries.map(([tag, count]) => `${tag}: ${count}`).join(" | ");
  }

  tagWrap.append(tagLabel, tagValue);
  els.summary.append(tagWrap);
}

function renderResults(errorMap) {
  els.results.innerHTML = "";

  const entries = Array.from(errorMap.entries()).sort((a, b) => b[1].jobs.length - a[1].jobs.length);
  if (entries.length === 0) {
    const p = document.createElement("p");
    p.textContent = "No matching errors found.";
    els.results.appendChild(p);
    return;
  }

  for (const [template, group] of entries) {
    const card = document.createElement("details");
    card.className = "error-card";

    const cardSummary = document.createElement("summary");
    cardSummary.className = "error-summary";

    const heading = document.createElement("h3");
    heading.className = "error-text";
    const titleBase = group.variants.length > 1 ? template : group.representative;
    heading.innerHTML = `(${group.jobs.length}) ${highlightErrorType(titleBase)}`;

    const count = document.createElement("p");
    count.textContent = `${group.jobs.length} job(s), ${group.totalHits} hit(s), ${group.variants.length} variant(s)`;

    const templateLine = document.createElement("p");
    templateLine.textContent = `Template: ${template}`;

    const variantsDetails = document.createElement("details");
    const variantsSummary = document.createElement("summary");
    variantsSummary.textContent = "Show grouped variants";
    const variantsList = document.createElement("ul");
    variantsList.className = "job-list";
    for (const [variantText, variantCount] of group.variants.slice(0, AUTO_GROUP_SETTINGS.maxVariantsToShow)) {
      const li = document.createElement("li");
      li.innerHTML = `${escapeHtml(String(variantCount))}x - ${highlightErrorType(variantText)}`;
      variantsList.appendChild(li);
    }
    variantsDetails.append(variantsSummary, variantsList);

    const ul = document.createElement("ul");
    ul.className = "job-list";

    for (const j of group.jobs) {
      const li = document.createElement("li");

      const link = document.createElement("a");
      link.href = j.htmlUrl;
      link.target = "_blank";
      link.rel = "noreferrer noopener";
      link.textContent = `${j.displayName} (#${j.id})`;

      const meta = document.createElement("span");
      meta.textContent = ` - conclusion: ${j.conclusion}`;

      li.append(link, meta);

      const actions = document.createElement("div");
      actions.className = "job-actions";

      const downloadArtifactBtn = document.createElement("button");
      downloadArtifactBtn.type = "button";
      downloadArtifactBtn.className = "secondary";
      downloadArtifactBtn.textContent = "Download Artifact";
      downloadArtifactBtn.addEventListener("click", () => downloadArtifactForJob(j, downloadArtifactBtn));
      actions.append(downloadArtifactBtn);

      li.appendChild(actions);

      if (j.sample && j.sample.trim()) {
        const details = document.createElement("details");
        const summary = document.createElement("summary");
        summary.textContent = "Show matched log snippet";
        const pre = document.createElement("pre");
        pre.className = "raw-log";
        pre.innerHTML = renderHighlightedSnippet(j.sample, j.matchedErrors);
        details.append(summary, pre);
        li.appendChild(details);
      }

      ul.appendChild(li);
    }

    cardSummary.append(heading);
    card.append(cardSummary, count, templateLine, variantsDetails, ul);
    els.results.appendChild(card);
  }
}

function extractArtifactDownloadUrl(text) {
  const source = String(text || "");
  const match = source.match(/Artifact download URL:\s*(https?:\/\/\S+)/i);
  if (!match) {
    return "";
  }

  const cleaned = match[1].trim().replace(/[\]\[)>("'.,;!?]+$/g, "");
  try {
    return new URL(cleaned).toString();
  } catch {
    return "";
  }
}

function triggerBrowserDownload(url) {
  const a = document.createElement("a");
  a.href = url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

async function downloadArtifactForJob(job, buttonEl) {
  if (!state.lastAnalyzedRun) {
    setStatus("Cannot download artifact before running analysis.");
    return;
  }

  const token = els.pat.value.trim();
  if (!token) {
    alert("PAT token is required to fetch job logs for artifact extraction.");
    return;
  }

  const artifactStepName = els.artifactStepName.value.trim();
  if (!artifactStepName) {
    alert("Artifact upload step name is required.");
    return;
  }

  const priorText = buttonEl.textContent;
  buttonEl.disabled = true;
  buttonEl.textContent = "Resolving...";

  try {
    setStatus(`Fetching artifact URL for ${job.displayName}...`);

    const rawLog = await fetchJobLogText(state.lastAnalyzedRun.owner, state.lastAnalyzedRun.repo, job.id, token);
    const extractionOptions = {
      containsMatch: els.stepMatchContains.checked,
      caseSensitive: els.stepCaseSensitive.checked,
      fallbackToWholeLog: true
    };

    const stepExtract = extractStepLog(rawLog, artifactStepName, extractionOptions);
    const artifactUrl =
      extractArtifactDownloadUrl(stepExtract.text) ||
      extractArtifactDownloadUrl(rawLog);

    if (!artifactUrl) {
      throw new Error(`Could not find an artifact download URL in step \"${artifactStepName}\" for this job.`);
    }

    debugLog("ARTIFACT", "Artifact URL extracted", {
      jobId: job.id,
      jobName: job.name,
      artifactStepName,
      usedWholeLog: stepExtract.usedWholeLog,
      artifactUrl
    });

    triggerBrowserDownload(artifactUrl);
    setStatus(`Started artifact download for ${job.displayName}.`);
  } catch (err) {
    debugLog("ERROR", "Artifact download failed", {
      jobId: job.id,
      message: err.message
    });
    setStatus(`Artifact download failed for ${job.displayName}: ${err.message}`);
    alert(err.message);
  } finally {
    buttonEl.disabled = false;
    buttonEl.textContent = priorText;
  }
}

function parseDisplayName(jobName) {
  const raw = String(jobName || "").trim();
  if (!raw) {
    return "Unnamed Job";
  }

  const parts = raw.split("/").map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) {
    return raw;
  }
  return parts[parts.length - 1];
}

function extractTags(displayName) {
  const m = displayName.match(/\(([^()]*)\)\s*$/);
  if (!m) {
    return ["cloud"];
  }

  const tags = m[1]
    .split(",")
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);

  return tags.length > 0 ? tags : ["cloud"];
}

function computeErrorsByTag(groupedErrors) {
  const map = new Map();

  for (const [, group] of groupedErrors.entries()) {
    const tagsForThisError = new Set();
    for (const job of group.jobs) {
      for (const tag of job.tags || ["cloud"]) {
        tagsForThisError.add(tag);
      }
    }
    for (const tag of tagsForThisError) {
      map.set(tag, (map.get(tag) || 0) + 1);
    }
  }

  return map;
}

function normalizeJobNameForComparison(name) {
  return normalizeText(String(name || "")).toLowerCase();
}

function collectFailedJobNames(jobs) {
  const failed = new Set();
  for (const job of jobs) {
    const isFailed = String(job.conclusion || "").toLowerCase() === "failure";
    if (!isFailed) {
      continue;
    }
    failed.add(normalizeJobNameForComparison(job.name));
  }
  return failed;
}

async function analyze() {
  if (state.running) {
    return;
  }

  const runUrl = els.runUrl.value.trim();
  const baselineRunUrl = els.baselineRunUrl.value.trim();
  const pat = els.pat.value.trim();
  const stepName = els.stepName.value.trim();

  if (!runUrl) {
    alert("Workflow run URL is required.");
    return;
  }

  if (!pat) {
    alert("PAT token is required.");
    return;
  }

  if (!stepName) {
    alert("Step name is required.");
    return;
  }

  clearUI();
  state.running = true;
  els.analyzeBtn.disabled = true;

  try {
    const parsed = parseRunUrl(runUrl);
    state.lastAnalyzedRun = { owner: parsed.owner, repo: parsed.repo, runId: parsed.runId };
    debugLog("INPUT", "Parsed run URL", parsed);

    setStatus("Fetching jobs...");
    const allJobs = await listAllJobs(parsed.owner, parsed.repo, parsed.runId, pat);

    let baselineFailedJobNames = new Set();
    if (baselineRunUrl) {
      const baselineParsed = parseRunUrl(baselineRunUrl);
      debugLog("INPUT", "Parsed baseline run URL", baselineParsed);
      setStatus("Fetching baseline jobs...");
      const baselineJobs = await listAllJobs(
        baselineParsed.owner,
        baselineParsed.repo,
        baselineParsed.runId,
        pat
      );
      baselineFailedJobNames = collectFailedJobNames(baselineJobs);
      debugLog("FILTER", "Baseline failed jobs collected", {
        baselineJobs: baselineJobs.length,
        baselineFailedJobs: baselineFailedJobNames.size
      });
    }

    const options = {
      containsMatch: els.stepMatchContains.checked,
      caseSensitive: els.stepCaseSensitive.checked,
      fallbackToWholeLog: els.debugFallbackToWholeLog.checked
    };

    const candidateJobs = [];
    for (const job of allJobs) {
      const step = pickStep(job, stepName, options);
      if (!step) {
        continue;
      }

      const stepFailed = String(step.conclusion || "").toLowerCase() === "failure";
      const jobFailed = String(job.conclusion || "").toLowerCase() === "failure";

      if (!stepFailed) {
        continue;
      }

      if (!jobFailed && !els.allowFailedStepInNonFailedJob.checked) {
        continue;
      }

      candidateJobs.push({ job, step });
    }

    const filteredCandidateJobs = candidateJobs.filter(({ job }) => {
      if (baselineFailedJobNames.size === 0) {
        return true;
      }
      return !baselineFailedJobNames.has(normalizeJobNameForComparison(job.name));
    });

    const excludedByBaseline = candidateJobs.length - filteredCandidateJobs.length;

    const maxJobs = Math.max(1, Number(els.maxJobs.value || 1));
    const selectedJobs = filteredCandidateJobs.slice(0, maxJobs);

    debugLog("FILTER", "Selected jobs for log processing", {
      totalJobs: allJobs.length,
      candidates: candidateJobs.length,
      candidatesAfterBaselineFilter: filteredCandidateJobs.length,
      excludedByBaseline,
      selected: selectedJobs.length,
      dryRun: els.dryRun.checked
    });

    const occurrences = [];
    let totalHits = 0;
    let processedJobs = 0;

    if (els.dryRun.checked) {
      setStatus("Dry run complete. Logs were not downloaded.");
      renderSummary({
        totalJobs: allJobs.length,
        candidateJobs: filteredCandidateJobs.length,
        processedJobs: 0,
        uniqueErrors: 0,
        totalHits: 0,
        excludedByBaseline,
        baselineUsed: Boolean(baselineRunUrl)
      });
      renderResults(new Map());
      return;
    }

    for (let i = 0; i < selectedJobs.length; i += 1) {
      const { job } = selectedJobs[i];
      setStatus(`Processing logs ${i + 1}/${selectedJobs.length}: ${job.name}`);

      let rawLog = "";
      try {
        rawLog = await fetchJobLogText(parsed.owner, parsed.repo, job.id, pat);
      } catch (err) {
        debugLog("ERROR", "Log download failed", { jobId: job.id, message: err.message });
        continue;
      }

      const extraction = extractStepLog(rawLog, stepName, options);
      if (els.debugStepParsing.checked) {
        debugLog("STEP", "Step extraction", {
          jobId: job.id,
          usedWholeLog: extraction.usedWholeLog,
          start: extraction.start,
          end: extraction.end,
          extractedLength: extraction.text.length
        });
      }

      let errors = [];
      try {
        errors = collectErrors(extraction.text, els.errorPattern.value, options.caseSensitive);
      } catch (err) {
        debugLog("ERROR", "Regex processing failed", { message: err.message });
        throw err;
      }

      if (els.debugRegex.checked) {
        debugLog("REGEX", "Error extraction result", {
          jobId: job.id,
          count: errors.length,
          errors
        });
      }

      const sampleText = els.debugStoreRaw.checked
        ? extraction.text.slice(0, 4000)
        : extractUsefulSample(extraction.text, errors);

      for (const errorText of errors) {
        occurrences.push({
          rawError: errorText,
          job: {
          id: job.id,
          name: job.name,
          displayName: parseDisplayName(job.name),
          tags: extractTags(parseDisplayName(job.name)),
          htmlUrl: job.html_url,
          conclusion: job.conclusion,
          sample: sampleText
          }
        });
        totalHits += 1;
      }

      processedJobs += 1;
    }

    const groupedErrors = groupErrorOccurrences(occurrences);
    const errorsByTag = computeErrorsByTag(groupedErrors);
    if (els.debugRegex.checked) {
      debugLog("GROUP", "Automatic grouping complete", {
        rawOccurrences: occurrences.length,
        groupedTemplates: groupedErrors.size,
        errorsByTag: Object.fromEntries(errorsByTag)
      });
    }

    renderSummary({
      totalJobs: allJobs.length,
      candidateJobs: filteredCandidateJobs.length,
      processedJobs,
      uniqueErrors: groupedErrors.size,
      totalHits,
      errorsByTag,
      excludedByBaseline,
      baselineUsed: Boolean(baselineRunUrl)
    });
    renderResults(groupedErrors);

    setStatus(`Done. Processed ${processedJobs} jobs and found ${groupedErrors.size} unique grouped errors.`);
  } catch (err) {
    setStatus(`Failed: ${err.message}`);
    debugLog("FATAL", "Analyze failed", { message: err.message, stack: err.stack });
    alert(err.message);
  } finally {
    state.running = false;
    els.analyzeBtn.disabled = false;
  }
}

function extractUsefulSample(text, errors) {
  const lines = splitLines(text);
  if (errors.length === 0) {
    return "";
  }

  const snippets = [];
  const maxSnippets = 3;
  for (const err of errors) {
    if (snippets.length >= maxSnippets) {
      break;
    }

    const idx = lines.findIndex((line) => line.includes(err));
    if (idx === -1) {
      continue;
    }

    const start = Math.max(0, idx - 2);
    const end = Math.min(lines.length - 1, idx + 2);
    snippets.push(lines.slice(start, end + 1).join("\n"));
  }

  return snippets.join("\n-----\n").slice(0, 2500);
}

function clearDebug() {
  state.debugLines = [];
  els.debugOutput.value = "";
}

els.analyzeBtn.addEventListener("click", analyze);
els.clearBtn.addEventListener("click", clearUI);
els.clearDebugBtn.addEventListener("click", clearDebug);
els.copyDebugBtn.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(els.debugOutput.value);
    setStatus("Debug log copied to clipboard.");
  } catch {
    setStatus("Failed to copy debug log.");
  }
});

restorePersistedInputs();
wireInputPersistence();
