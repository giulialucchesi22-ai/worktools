const STORAGE_KEY = "bid-tool-project-v1";

const defaultFacts = [
  ["项目名称", "未识别"],
  ["招标编号", "未识别"],
  ["开标时间", "未识别"],
  ["最高限价", "未识别"],
  ["投标保证金", "未识别"],
  ["评标方法", "未识别"]
];

const defaultScoreRules = [
  { item: "价格得分", score: "待识别", requirement: "导入招标文件后自动提取。" },
  { item: "商务得分", score: "待识别", requirement: "导入招标文件后自动提取。" },
  { item: "技术得分", score: "待识别", requirement: "导入招标文件后自动提取。" }
];

const defaultRejectRules = ["导入招标文件后自动提取废标项、否决项、星号条款。"];

const defaultOutline = [
  "项目理解与需求分析",
  "总体技术方案",
  "软件功能模块设计",
  "系统集成与部署方案",
  "项目实施计划",
  "项目团队与人员安排",
  "运维及售后服务方案",
  "安全合规与国产化适配",
  "培训方案",
  "附件与证据材料清单"
];

let state = loadState();
let activeSectionId = state.sections[0]?.id;
let chapterQuery = "";
let chapterFilter = "all";

function createSections(titles = defaultOutline) {
  const sections = titles.map((item, index) => {
    const isString = typeof item === "string";
    const section = isString ? { title: item } : item;
    const level = Number(section.level || inferLevel(section.title || ""));
    const headingFormat = section.headingFormat || { styleName: section.headingStyle || `Heading ${level}` };
    const bodyFormat = section.bodyFormat || { styleName: section.bodyStyle || "Normal" };
    const tableFormat = section.tableFormat || { styleName: section.tableStyle || "Normal Table" };
    const pointResponse = splitRequirementAndResponse(section.body || "");
    return {
      id: `section-${Date.now()}-${index}`,
      title: section.title || `章节${index + 1}`,
      level,
      headingStyle: section.headingStyle || headingFormat.styleName || `Heading ${level}`,
      bodyStyle: section.bodyStyle || bodyFormat.styleName || "Normal",
      tableStyle: section.tableStyle || tableFormat.styleName || "Normal Table",
      headingFormat,
      bodyFormat,
      tableFormat,
      page: section.page || "",
      paragraphIndex: section.paragraphIndex || index + 1,
      status: section.status || "未开篇",
      isPointResponse: Boolean(section.isPointResponse || pointResponse.hasResponse || String(section.responseText || "").trim()),
      requirementText: section.requirementText ?? (pointResponse.hasResponse ? pointResponse.requirement : ""),
      satisfaction: section.satisfaction || pointResponse.satisfaction || "完全满足",
      responseText: section.responseText ?? (pointResponse.hasResponse ? pointResponse.response : ""),
      body: section.body ?? (isString && index === 0 ? "本章节用于说明对招标项目背景、业务目标、关键需求、评分重点和实施边界的理解。" : ""),
      images: normalizeImages(section.images),
      tables: normalizeTables(section.tables)
    };
  });
  return ensureProposalFrameworkSections(sections);
}

function createFrameworkSection(title, level = 2) {
  return {
    id: `section-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    title,
    level,
    headingStyle: `Heading ${level}`,
    bodyStyle: "Normal",
    tableStyle: "Normal Table",
    headingFormat: { styleName: `Heading ${level}` },
    bodyFormat: { styleName: "Normal" },
    tableFormat: { styleName: "Normal Table" },
    page: "",
    paragraphIndex: 0,
    status: "未开篇",
    isPointResponse: false,
    requirementText: "",
    satisfaction: "完全满足",
    responseText: "",
    body: "",
    images: [],
    tables: []
  };
}

function titleMatches(section, pattern) {
  return pattern.test(String(section.title || "").replace(/\s+/g, ""));
}

function insertBeforeTitle(sections, section, targetPattern) {
  const index = sections.findIndex((item) => titleMatches(item, targetPattern));
  sections.splice(index >= 0 ? index : sections.length, 0, section);
}

function ensureProposalFrameworkSections(sections) {
  const has = (pattern) => sections.some((section) => titleMatches(section, pattern));
  if (!has(/^2\.2技术方案$/)) {
    insertBeforeTitle(sections, createFrameworkSection("2.2 技术方案", 2), /^(技术需求|技术指标|性能要求|技术架构方案说明)$/);
  }
  if (!has(/^2\.3项目实施方案$/)) {
    insertBeforeTitle(sections, createFrameworkSection("2.3 项目实施方案", 2), /^项目实施计划/);
  }
  if (!has(/^2\.4项目团队人员$/)) {
    insertBeforeTitle(sections, createFrameworkSection("2.4 项目团队人员", 2), /^(人员团队要求|项目团队|团队人员)/);
  }
  if (!has(/^2\.5运维及增值服务方案$/)) {
    insertBeforeTitle(sections, createFrameworkSection("2.5 运维及增值服务方案", 2), /^运维服务/);
  }
  if (!has(/^3[.．]?其他材料$/)) {
    insertBeforeTitle(sections, createFrameworkSection("3.其他材料", 1), /^(验收\/考核标准及付款安排|验收\/考核标准|付款安排)$/);
  }
  return sections;
}

function inferLevel(title) {
  if (/^\d+(?:[.．]\d+){3,}/.test(title)) return 5;
  if (/^\d+(?:[.．]\d+){2,}/.test(title)) return 4;
  if (/^\d+(?:[.．]\d+){1,}/.test(title)) return 3;
  if (/^\d+[、.．]/.test(title)) return 2;
  return 1;
}

function normalizeImages(images = []) {
  return images.map((image, index) => {
    if (typeof image === "string") {
      return { src: image, name: `章节图片-${index + 1}.png`, savedAt: "" };
    }
    return {
      src: image.src || "",
      name: image.name || `章节图片-${index + 1}.png`,
      savedAt: image.savedAt || ""
    };
  }).filter((image) => image.src);
}

function normalizeTables(tables = []) {
  return tables.map((table, index) => ({
    id: table.id || `table-${index + 1}`,
    name: table.name || `表格 ${index + 1}`,
    rows: (table.rows || []).map((row) => row.map((cell) => String(cell ?? ""))),
    styleName: table.styleName || table.tableFormat?.styleName || "Normal Table",
    tableFormat: table.tableFormat || { styleName: table.styleName || "Normal Table" },
    savedAt: table.savedAt || ""
  })).filter((table) => table.rows.length);
}

function loadState() {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      if (parsed.sections?.length) {
        return { templateFile: "", ...parsed, sections: createSections(parsed.sections) };
      }
    } catch {
      // Use defaults.
    }
  }
  return {
    importedFile: "未导入文件",
    templateFile: "",
    projectName: "投标文件解析与应标书框架生成",
    projectCode: "未导入招标文件",
    openTime: "",
    facts: defaultFacts,
    scoreRules: defaultScoreRules,
    rejectRules: defaultRejectRules,
    sections: createSections()
  };
}

function saveLocal() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(compactProject(state)));
  } catch (error) {
    try {
      localStorage.removeItem(STORAGE_KEY);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(compactProject(state, true)));
      showToast("项目已保存，超大图片请以后端模板图片为准");
    } catch {
      showToast("浏览器缓存空间不足，请先导出或重新导入模板");
    }
  }
}

function compactProject(project, stripDataImages = false) {
  return {
    ...project,
    sections: (project.sections || []).map((section) => ({
      ...section,
      images: normalizeImages(section.images).filter((image) => !stripDataImages || !image.src.startsWith("data:")),
      tables: normalizeTables(section.tables)
    }))
  };
}

function qs(selector) {
  return document.querySelector(selector);
}

function qsa(selector) {
  return [...document.querySelectorAll(selector)];
}

function render() {
  renderHeader();
  renderImport();
  renderFacts();
  renderOutline();
  renderWrite();
  renderReview();
  renderExport();
  renderSideStatus();
  bindOpenButtons();
}

function renderHeader() {
  qs("#projectTitle").textContent = state.projectName || "投标文件解析与应标书框架生成";
  qs("#projectCode").textContent = state.projectCode || "未导入招标文件";
  qs("#openTimeText").textContent = state.openTime || "导入文件后自动识别";
  updateCountdown();
}

function renderImport() {
  qs("#import").innerHTML = `
    <div class="hero-grid">
      <section class="upload-box">
        <h2>导入招标文件</h2>
        <p>支持本地 .docx 和 .doc 文件解析。PDF 解析接口已预留，缺少解析库时会给出提示。</p>
        <div class="upload-control">
          <input id="fileInput" type="file" accept=".doc,.docx,.pdf,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" />
          <div class="row-actions">
            <button class="primary" id="parseBtn">开始解析</button>
            <button class="ghost" id="resetBtn">重置项目</button>
          </div>
          <p id="fileStatus">当前：${escapeHtml(state.importedFile)}</p>
        </div>
      </section>
      <section class="panel">
        <h2>解析结果</h2>
        <div class="list">
          <div class="check-item"><strong>核心信息</strong><p>项目名称、招标编号、开标时间、最高限价、保证金。</p></div>
          <div class="check-item"><strong>评分标准</strong><p>价格、商务、技术评分项和应答重点。</p></div>
          <div class="check-item"><strong>废标项</strong><p>星号条款、否决条款、报价泄露、保证金等红线。</p></div>
          <div class="check-item"><strong>目录建议</strong><p>根据招标文件结构和评分规则生成应标目录。</p></div>
        </div>
      </section>
    </div>
  `;
  qs("#parseBtn").addEventListener("click", parseFile);
  qs("#resetBtn").addEventListener("click", resetProject);
}

function renderFacts() {
  qs("#facts").innerHTML = `
    <section class="panel">
      <div class="section-title">
        <div>
          <h2>核心重要信息</h2>
          <p>这些信息会进入项目首页、检查规则和导出封面。</p>
        </div>
        <button class="ghost" data-next="outline">查看应标目录</button>
      </div>
      <div class="fact-grid">
        ${state.facts.map(([label, value]) => `<div class="card"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`).join("")}
      </div>
    </section>
    <section class="panel">
      <h2>关键评分标准</h2>
      <div class="table-wrap">${scoreTable()}</div>
    </section>
    <section class="panel">
      <h2>废标项与红线</h2>
      <div class="list">
        ${state.rejectRules.map((rule) => `<div class="check-item"><span class="tag red">风险</span><strong>${escapeHtml(rule)}</strong></div>`).join("")}
      </div>
    </section>
  `;
  bindNextButtons();
}

function renderOutline() {
  qs("#outline").innerHTML = `
    <div class="outline-layout">
      <section class="panel">
        <div class="section-title">
          <h2>应标书框架目录</h2>
          <button class="primary" id="addOutlineBtn">新增章节</button>
        </div>
        <div class="list">
          ${state.sections.map((section) => outlineItem(section)).join("")}
        </div>
      </section>
      <section class="panel">
        <h2>本地 Word 模板</h2>
        <p>可导入本地 .docx 应标模板，系统会识别模板标题和章节，并在导出时以该模板作为格式底稿。</p>
        <div class="upload-control compact">
          <input id="templateInput" type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" />
          <div class="row-actions">
            <button class="primary" id="importTemplateBtn">导入模板并识别目录</button>
          </div>
          <p id="templateStatus">当前模板：${escapeHtml(state.templateFile || "未导入模板")}</p>
        </div>
      </section>
      <section class="panel">
        <h2>目录生成依据</h2>
        <p>目录尽量覆盖评分项、技术规范、实施、运维、安全和附件材料，保持少而完整。</p>
        <div class="table-wrap">${scoreTable()}</div>
      </section>
    </div>
  `;
  qs("#addOutlineBtn").addEventListener("click", addSection);
  qs("#importTemplateBtn").addEventListener("click", importTemplate);
  qsa("[data-title-id]").forEach((input) => {
    input.addEventListener("input", (event) => {
      findSection(event.target.dataset.titleId).title = event.target.value;
      saveLocal();
      renderWrite();
      renderExport();
    });
  });
  qsa("[data-delete-id]").forEach((button) => button.addEventListener("click", () => deleteSection(button.dataset.deleteId)));
}

function outlineItem(section) {
  return `
    <div class="outline-item ${section.id === activeSectionId ? "active" : ""}">
      <input data-title-id="${section.id}" value="${escapeHtml(section.title)}" />
      <div class="row-actions">
        <button class="plain" data-open-id="${section.id}">编写</button>
        <button class="danger" data-delete-id="${section.id}">删除</button>
      </div>
    </div>
  `;
}

function renderWrite() {
  const active = findSection(activeSectionId) || state.sections[0];
  activeSectionId = active.id;
  active.images = normalizeImages(active.images);
  active.tables = normalizeTables(active.tables);
  const pointResponse = splitRequirementAndResponse(active.body || "");
  const pointMode = isPointResponseSection(active);
  const requirementValue = active.requirementText ?? pointResponse.requirement;
  const satisfactionValue = active.satisfaction || pointResponse.satisfaction || "完全满足";
  const responseValue = active.responseText ?? pointResponse.response;
  const filledCount = state.sections.filter((section) => section.body.trim()).length;
  const pointCount = state.sections.filter((section) => isPointResponseSection(section)).length;
  const visibleSections = state.sections
    .map((section, index) => ({ section, index }))
    .filter(({ section }) => chapterFilter === "all" || isPointResponseSection(section));
  const completion = state.sections.length ? Math.round((filledCount / state.sections.length) * 100) : 0;
  qs("#write").innerHTML = `
    <div class="writer-workbench">
      <aside class="writer-sidebar">
        <section class="panel compact-panel">
          <h2>模板上传</h2>
          <div class="mini-upload">
            <input id="writeTemplateInput" type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" />
            <button class="primary" id="writeImportTemplateBtn">识别模板章节</button>
          </div>
          <p>当前模板：${escapeHtml(state.templateFile || "未导入模板")}</p>
        </section>

        <section class="panel compact-panel">
          <h2>编写进度</h2>
          <div class="progress-track"><span style="width:${completion}%"></span></div>
          <strong>已复核 ${filledCount}/${state.sections.length}（${completion}%）</strong>
        </section>

        <section class="panel chapter-panel">
          <div class="chapter-panel-head">
            <h2>章节目录</h2>
            <button class="ghost tiny" id="locateChapterBtn" type="button">定位当前</button>
          </div>
          <div class="chapter-filter">
            <button class="${chapterFilter === "all" ? "active" : ""}" data-chapter-filter="all" type="button">全部章节（${state.sections.length}）</button>
            <button class="${chapterFilter === "point" ? "active" : ""}" data-chapter-filter="point" type="button">点对点章节（${pointCount}）</button>
          </div>
          <input id="chapterSearchInput" class="chapter-search" type="search" placeholder="搜索章节" value="${escapeHtml(chapterQuery)}" />
          <div class="chapter-tree">
            ${visibleSections.length ? visibleSections.map(({ section, index }) => chapterTreeItem(section, index, chapterQuery)).join("") : `<p class="empty-note">当前筛选下暂无章节。</p>`}
          </div>
        </section>
      </aside>

      <section class="writer-main">
        <div class="chapter-summary">
          <div>
            <input id="chapterName" type="text" value="${escapeHtml(active.title)}" />
            <p>${active.page ? `第 ${escapeHtml(active.page)} 页 · ` : ""}${escapeHtml(active.headingStyle || "Heading")} · 正文样式 ${escapeHtml(active.bodyStyle || "Normal")}</p>
          </div>
          <span class="status-pill ${active.body.trim() ? "done" : ""}">${active.body.trim() ? "已编写" : "未开篇"}</span>
        </div>

        <section class="editor-card">
          <div class="editor-head">
            <div>
              <h2>文字内容</h2>
              <p>选择左侧章节后，在这里填写与本章节正文并保存。</p>
            </div>
            <div class="toolbar">
              <button class="ghost" id="insertTableBtn">插入表格说明</button>
            </div>
          </div>
          <div class="editor-body">
            ${pointMode ? `
              <div class="smart-response-tip">
                原始需求保留标书内容；应答内容导出时将加下划线，便于和原始需求区分。
              </div>
              <label class="point-field">
                <span>原始需求</span>
                <textarea id="requirementText" class="requirement-editor" placeholder="这里展示或填写标书原始需求/要求。">${escapeHtml(requirementValue)}</textarea>
              </label>
              <div class="point-response-row">
                <label class="point-field satisfaction-field">
                  <span>满足度应答</span>
                  <select id="satisfactionSelect">
                    ${["完全满足", "部分满足", "不满足"].map((item) => `<option value="${item}" ${item === satisfactionValue ? "selected" : ""}>${item}</option>`).join("")}
                  </select>
                </label>
                <button class="primary" id="smartResponseBtn">智能点对点写作</button>
              </div>
              <label class="point-field">
                <span>应答内容</span>
                <textarea id="chapterText" class="formatted-editor response-editor ${formatClass(active.level)}" placeholder="这里填写应答正文。点击“智能点对点写作”可根据原始需求生成。">${escapeHtml(responseValue)}</textarea>
              </label>
            ` : `
              <textarea id="chapterText" class="formatted-editor ${formatClass(active.level)}" placeholder="在这里填写本章节内容。导出时会优先沿用 Word 模板样式。">${escapeHtml(active.body)}</textarea>
            `}
          </div>
        </section>

        <section class="editor-card">
          <div class="editor-head">
            <div>
              <h2>表格内容</h2>
              <p>从 Word 源文件识别出的表格，可直接修改单元格并保存；导出时沿用原表格样式。</p>
            </div>
          </div>
          <div class="table-editor-list">
            ${active.tables.length ? active.tables.map((table, index) => tableEditor(table, index)).join("") : `<p class="empty-note">当前章节暂无表格。</p>`}
          </div>
        </section>

        <section class="editor-card">
          <div class="editor-head">
            <div>
              <h2>图片素材</h2>
              <p>图片为业务插图，可选择文件添加；导出时按章节写入，并保留图片名称。</p>
            </div>
          </div>
          <div class="image-uploader">
            <div class="drop-zone" id="pasteImageZone" tabindex="0" role="button" aria-label="粘贴图片到当前章节">点击这里聚焦，然后按 Ctrl+V 粘贴截图到当前章节</div>
            <div class="image-fields">
              <input id="imageInput" type="file" accept="image/*" />
              <input id="imageNameInput" type="text" placeholder="图片名称，例如：总体架构图.png" />
              <button class="ghost" id="readClipboardImageBtn">读取剪贴板图片</button>
              <button class="primary" id="addNamedImageBtn">添加图片</button>
            </div>
          </div>
          <div class="image-grid">
            ${active.images.length ? active.images.map((image, index) => imageCard(image, index)).join("") : `<p class="empty-note">当前章节暂无图片。</p>`}
          </div>
        </section>

        <section class="editor-card">
          <div class="editor-head">
            <div>
              <h2>格式识别</h2>
              <p>展示当前章节从 Word 模板识别到的标题、正文和表格样式。</p>
            </div>
          </div>
          <div class="format-grid">
            ${formatBlock("标题格式", active.headingFormat || { styleName: active.headingStyle || "Heading" })}
            ${formatBlock("正文格式", active.bodyFormat || { styleName: active.bodyStyle || "Normal" })}
            ${formatBlock("表格样式", active.tableFormat || { styleName: active.tableStyle || "Normal Table" })}
          </div>
          ${stabilityPrinciples()}
        </section>
      </section>
    </div>
  `;
  bindOpenButtons();
  const chapterSearchInput = qs("#chapterSearchInput");
  chapterSearchInput?.addEventListener("input", (event) => {
    chapterQuery = event.target.value.trim();
    renderWrite();
    qs("#chapterSearchInput")?.focus();
  });
  qsa("[data-chapter-filter]").forEach((button) => {
    button.addEventListener("click", () => {
      chapterFilter = button.dataset.chapterFilter;
      renderWrite();
    });
  });
  qs("#locateChapterBtn")?.addEventListener("click", () => scrollActiveChapterIntoView(true));
  qs("#writeImportTemplateBtn").addEventListener("click", () => {
    const templateInput = qs("#writeTemplateInput");
    if (templateInput.files?.length) {
      const button = qs("#writeImportTemplateBtn");
      button.disabled = true;
      button.textContent = "识别中...";
      importTemplateFromFile(templateInput.files[0], button, "识别模板章节");
    } else {
      showToast("请选择本地 Word 模板");
    }
  });
  qs("#chapterName").addEventListener("input", (event) => {
    active.title = event.target.value;
    saveLocal();
    renderOutline();
    renderExport();
  });
  if (pointMode) {
    qs("#requirementText").addEventListener("input", (event) => {
      active.requirementText = event.target.value;
      active.isPointResponse = true;
      updateSectionBodyFromPoint(active);
      saveLocal();
      renderReview();
      renderExport();
    });
    qs("#satisfactionSelect").addEventListener("change", (event) => {
      active.satisfaction = event.target.value;
      active.isPointResponse = true;
      updateSectionBodyFromPoint(active);
      saveLocal();
      renderReview();
      renderExport();
    });
    qs("#chapterText").addEventListener("input", (event) => {
      active.responseText = event.target.value;
      active.isPointResponse = true;
      updateSectionBodyFromPoint(active);
      saveLocal();
      renderReview();
      renderExport();
    });
    qs("#smartResponseBtn").addEventListener("click", () => smartPointResponse(active));
  } else {
    qs("#chapterText").addEventListener("input", (event) => {
      active.body = event.target.value;
      active.status = active.body.trim() ? "已编写" : "未开篇";
      saveLocal();
      renderReview();
      renderExport();
    });
  }
  qs("#addNamedImageBtn").addEventListener("click", () => addImageFromInput(active));
  qs("#readClipboardImageBtn").addEventListener("click", () => readClipboardImage(active));
  bindPasteImage(active);
  bindTableEditors(active);
  qsa("[data-delete-image]").forEach((button) => button.addEventListener("click", () => deleteImage(active, Number(button.dataset.deleteImage))));
  qsa("[data-save-image-name]").forEach((button) => button.addEventListener("click", () => saveImageName(active, Number(button.dataset.saveImageName))));
  qsa("[data-image-name]").forEach((input) => {
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        saveImageName(active, Number(input.dataset.imageName));
      }
    });
  });
  qs("#insertTableBtn").addEventListener("click", () => {
    if (isPointResponseSection(active)) {
      active.responseText = `${active.responseText || ""}\n\n[表格说明：请在此补充关键指标、响应内容、证明材料或项目计划表。导出后按模板表格样式统一处理。]`.trim();
      updateSectionBodyFromPoint(active);
    } else {
      active.body += "\n\n[表格说明：请在此补充关键指标、响应内容、证明材料或项目计划表。导出后按模板表格样式统一处理。]";
      active.status = "已编写";
    }
    saveLocal();
    renderWrite();
  });
  focusActiveChapter();
}

function chapterTreeItem(section, index, query = "") {
  const level = Math.max(1, Math.min(5, Number(section.level || 1)));
  const next = state.sections[index + 1];
  const hasChildren = next && Number(next.level || 1) > level;
  const title = section.title || "";
  const matched = !query || title.toLowerCase().includes(query.toLowerCase());
  const pageLabel = section.page ? `P${section.page}` : "P-";
  const currentAttr = section.id === activeSectionId ? 'data-current-chapter="true"' : "";
  return `
    <button class="chapter-node level-${level} ${section.id === activeSectionId ? "active" : ""} ${matched ? "" : "search-hidden"}" data-open-id="${section.id}" title="${escapeHtml(title)}" ${currentAttr}>
      <span class="tree-caret">${hasChildren ? "▾" : ""}</span>
      <span class="tree-title">${escapeHtml(title)}</span>
      <span class="tree-page" title="章节所在页码">${escapeHtml(pageLabel)}</span>
    </button>
  `;
}

function imageCard(image, index) {
  const status = image.savedAt === "源文件" ? "源文件名称" : (image.savedAt ? `已保存 ${image.savedAt}` : "尚未保存名称");
  return `
    <div class="image-card">
      <img src="${image.src}" alt="${escapeHtml(image.name)}" />
      <span>图片名称</span>
      <input class="image-name-input" data-image-name="${index}" value="${escapeHtml(image.name)}" />
      <small class="image-save-status">${escapeHtml(status)}</small>
      <button class="ghost" data-save-image-name="${index}">保存名称</button>
      <button class="danger" data-delete-image="${index}">删除图片</button>
    </div>
  `;
}

function tableEditor(table, tableIndex) {
  const status = table.savedAt === "源文件" ? "源文件表格" : (table.savedAt ? `已保存 ${table.savedAt}` : "尚未保存表格");
  return `
    <div class="table-editor" data-table-editor="${tableIndex}">
      <div class="table-editor-head">
        <div>
          <strong>${escapeHtml(table.name)}</strong>
          <span>${escapeHtml(table.styleName || "Normal Table")} · ${table.rows.length} 行</span>
        </div>
        <small>${escapeHtml(status)}</small>
      </div>
      <div class="editable-table-wrap">
        <table class="editable-table">
          <tbody>
            ${table.rows.map((row, rowIndex) => `
              <tr>
                ${row.map((cell, colIndex) => `
                  <td><textarea data-table-cell="${tableIndex}:${rowIndex}:${colIndex}">${escapeHtml(cell)}</textarea></td>
                `).join("")}
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
      <div class="row-actions">
        <button class="ghost" data-add-table-row="${tableIndex}">新增行</button>
        <button class="ghost" data-add-table-col="${tableIndex}">新增列</button>
        <button class="primary" data-save-table="${tableIndex}">保存表格</button>
      </div>
    </div>
  `;
}

function bindTableEditors(section) {
  qsa("[data-save-table]").forEach((button) => button.addEventListener("click", () => saveTable(section, Number(button.dataset.saveTable))));
  qsa("[data-add-table-row]").forEach((button) => button.addEventListener("click", () => addTableRow(section, Number(button.dataset.addTableRow))));
  qsa("[data-add-table-col]").forEach((button) => button.addEventListener("click", () => addTableCol(section, Number(button.dataset.addTableCol))));
}

function saveTable(section, tableIndex) {
  section.tables = normalizeTables(section.tables);
  const table = section.tables[tableIndex];
  if (!table) return;
  const cells = qsa(`[data-table-cell^="${tableIndex}:"]`);
  cells.forEach((cell) => {
    const [, rowIndex, colIndex] = cell.dataset.tableCell.split(":").map(Number);
    if (!table.rows[rowIndex]) table.rows[rowIndex] = [];
    table.rows[rowIndex][colIndex] = cell.value;
  });
  table.savedAt = currentTimeText();
  saveLocal();
  renderWrite();
  renderExport();
  showToast("表格已保存");
}

function addTableRow(section, tableIndex) {
  section.tables = normalizeTables(section.tables);
  const table = section.tables[tableIndex];
  if (!table) return;
  const colCount = Math.max(1, ...table.rows.map((row) => row.length));
  table.rows.push(Array(colCount).fill(""));
  saveLocal();
  renderWrite();
}

function addTableCol(section, tableIndex) {
  section.tables = normalizeTables(section.tables);
  const table = section.tables[tableIndex];
  if (!table) return;
  table.rows = table.rows.map((row) => [...row, ""]);
  saveLocal();
  renderWrite();
}

function formatBlock(title, format) {
  return `
    <div class="format-card">
      <h3>${escapeHtml(title)}</h3>
      <pre>${escapeHtml(JSON.stringify(format, null, 2))}</pre>
    </div>
  `;
}

function stabilityPrinciples() {
  return `
    <div class="stability-inline">
      <h3>稳定性原则</h3>
      <div class="principle-list">
        <div><strong>源文件只读</strong><p>导入文件只解析，不直接修改原始招标文件或模板文件。</p></div>
        <div><strong>结构化保存</strong><p>核心信息、目录、章节、图片和检查结果分开保存。</p></div>
        <div><strong>模板化导出</strong><p>导出 Word 优先沿用本地模板，减少字体、编号、表格和图片跑版。</p></div>
      </div>
    </div>
  `;
}

function focusActiveChapter() {
  setTimeout(() => scrollActiveChapterIntoView(false), 0);
}

function scrollActiveChapterIntoView(forceFocus = false) {
  const activeNode = document.querySelector("[data-current-chapter='true']");
  if (!activeNode) return;
  activeNode.scrollIntoView({ block: "center", inline: "nearest" });
  if (forceFocus || document.activeElement?.id !== "chapterText") {
    activeNode.focus({ preventScroll: true });
  }
}

function formatClass(level) {
  return `format-heading-${Math.max(1, Math.min(5, Number(level || 1)))}`;
}

function renderReview() {
  const checks = buildChecks();
  const score = Math.max(0, 100 - checks.filter((item) => item.level !== "pass").length * 8);
  qs("#review").innerHTML = `
    <section class="panel">
      <div class="section-title">
        <div>
          <h2>文件检查与模拟评分</h2>
          <p>第一版先做稳定规则检查，后续再扩展更复杂的审查。</p>
        </div>
        <button class="primary" id="rerunReviewBtn">重新检查</button>
      </div>
      <div class="score-box">
        <div class="score-ring"><strong>${score}</strong></div>
        <div class="list">
          ${checks.map((item) => `
            <div class="check-item">
              <span class="tag ${item.level === "pass" ? "green" : item.level === "warn" ? "amber" : "red"}">${item.label}</span>
              <strong>${escapeHtml(item.title)}</strong>
              <p>${escapeHtml(item.note)}</p>
            </div>
          `).join("")}
        </div>
      </div>
    </section>
  `;
  qs("#rerunReviewBtn").addEventListener("click", () => {
    renderReview();
    showToast("检查已更新");
  });
}

function renderExport() {
  qs("#export").innerHTML = `
    <section class="panel">
      <div class="section-title">
        <div>
          <h2>本地导出</h2>
          <p>导出真实 .docx 文件，可继续用 Word 修改。图片会作为附件缩略图写入文档。</p>
        </div>
        <div class="row-actions">
          <button class="ghost" id="downloadHtmlBtn">导出HTML</button>
          <button class="primary" id="downloadDocxBtn">导出DOCX</button>
        </div>
      </div>
      <div class="metric-grid">
        <div class="card"><span>格式来源</span><strong>${escapeHtml(state.templateFile || "默认格式")}</strong></div>
        <div class="card"><span>模板导出</span><strong>${state.templateFile ? "按本地模板底稿" : "未导入模板"}</strong></div>
        <div class="card"><span>目录来源</span><strong>${state.templateFile ? "模板章节识别" : "招标文件建议"}</strong></div>
        <div class="card"><span>图片</span><strong>按章节插入</strong></div>
      </div>
    </section>
    <section class="doc-preview">${documentHtml(false)}</section>
  `;
  qs("#downloadHtmlBtn").addEventListener("click", downloadHtml);
  qs("#downloadDocxBtn").addEventListener("click", downloadDocx);
}

function renderSideStatus() {
  const filled = state.sections.filter((section) => section.body.trim()).length;
  const images = state.sections.reduce((sum, section) => sum + normalizeImages(section.images).length, 0);
  qs("#sideStatus").innerHTML = `
    <strong>当前项目状态</strong>
    <p>已导入：${escapeHtml(state.importedFile)}</p>
    <p>应标模板：${escapeHtml(state.templateFile || "未导入")}</p>
    <p>目录章节：${state.sections.length}个</p>
    <p>已填写章节：${filled}个</p>
    <p>图片材料：${images}张</p>
  `;
}

async function parseFile() {
  const file = qs("#fileInput").files?.[0];
  if (!file) {
    showToast("请选择本地招标文件");
    return;
  }
  const button = qs("#parseBtn");
  button.disabled = true;
  button.textContent = "解析中...";
  const form = new FormData();
  form.append("file", file);
  try {
    const response = await fetch("/api/analyze", { method: "POST", body: form });
    if (!response.ok) throw new Error(await response.text());
    const result = await response.json();
    applyAnalysis(result);
    switchView("facts");
    showToast("解析完成");
  } catch (error) {
    showToast(`解析失败：${error.message || error}`);
  } finally {
    button.disabled = false;
    button.textContent = "开始解析";
  }
}

async function importTemplate() {
  const file = qs("#templateInput").files?.[0];
  if (!file) {
    showToast("请选择本地 Word 模板");
    return;
  }
  const button = qs("#importTemplateBtn");
  button.disabled = true;
  button.textContent = "识别中...";
  await importTemplateFromFile(file, button, "导入模板并识别目录");
}

async function importTemplateFromFile(file, button, resetText) {
  const form = new FormData();
  form.append("file", file);
  try {
    const response = await fetch("/api/import-template", { method: "POST", body: form });
    if (!response.ok) throw new Error(await response.text());
    const result = await response.json();
    state.templateFile = result.filename || file.name;
    if (result.outline?.length) {
      state.sections = createSections(result.outline);
      activeSectionId = state.sections[0].id;
    }
    saveLocal();
    render();
    showToast(result.outline?.length ? "模板目录已识别" : "模板已导入，未识别到明确目录");
  } catch (error) {
    showToast(`模板导入失败：${error.message || error}`);
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = resetText;
    }
  }
}

function applyAnalysis(result) {
  state.importedFile = result.filename || state.importedFile;
  state.projectName = result.projectName || factValue(result.facts, "项目名称") || state.projectName;
  state.projectCode = factValue(result.facts, "招标编号") || state.importedFile;
  state.openTime = factValue(result.facts, "开标时间") || "";
  state.facts = result.facts?.length ? result.facts : state.facts;
  state.scoreRules = result.scoreRules?.length ? result.scoreRules : state.scoreRules;
  state.rejectRules = result.rejectRules?.length ? result.rejectRules : state.rejectRules;
  if (result.outline?.length) {
    state.sections = createSections(result.outline);
    activeSectionId = state.sections[0].id;
  }
  saveLocal();
  render();
}

async function saveProject() {
  saveLocal();
  try {
    const response = await fetch("/api/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(projectPayload())
    });
    if (!response.ok) throw new Error(await response.text());
    showToast("项目已保存");
  } catch (error) {
    showToast(`保存失败：${error.message || error}`);
  }
}

async function downloadDocx() {
  saveLocal();
  try {
    const response = await fetch("/api/export-docx", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(projectPayload())
    });
    if (!response.ok) throw new Error(await response.text());
    const blob = await response.blob();
    downloadBlob(blob, "应标文件框架.docx");
    showToast("DOCX已导出");
  } catch (error) {
    showToast(`导出失败：${error.message || error}`);
  }
}

function downloadHtml() {
  const blob = new Blob([documentHtml(true)], { type: "text/html;charset=utf-8" });
  downloadBlob(blob, "应标文件框架.html");
}

function downloadBlob(blob, filename) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.click();
  URL.revokeObjectURL(link.href);
}

function splitRequirementAndResponse(text) {
  const raw = String(text || "").trim();
  if (!raw) return { requirement: "", satisfaction: "完全满足", response: "", hasResponse: false };
  const match = raw.match(/(?:^|\n)应答[:：]\s*(完全满足|部分满足|不满足|满足|不适用)?\s*([\s\S]*)/);
  if (!match || match.index === undefined) {
    return { requirement: raw, satisfaction: "完全满足", response: "", hasResponse: false };
  }
  return {
    requirement: raw.slice(0, match.index).trim(),
    satisfaction: match[1] || "完全满足",
    response: match[2].trim(),
    hasResponse: true
  };
}

function isPointResponseSection(section) {
  const parsed = splitRequirementAndResponse(section.body || "");
  const hasResponse = Boolean(section.isPointResponse || parsed.hasResponse || String(section.responseText || "").trim());
  if (!hasResponse) return false;
  const title = String(section.title || "").trim();
  const level = Number(section.level || 1);
  const broadTitle = /^(项目背景|业务需求|一般性业务需求|个性化业务需求|需求分析和应答情况|技术方案|数据洞察与运营|后台配置与管理|技术需求|安全要求|采购服务内容|运维服务内容|运维服务要求)$/.test(title);
  if (broadTitle) return false;
  return level >= 5 || /^[.．·、]/.test(title) || /(承诺函|技术指标|性能要求|付款安排|验收\/考核标准)/.test(title);
}

function stripResponsePrefix(text) {
  return String(text || "").replace(/^应答[:：]\s*(?:完全满足|部分满足|不满足|满足|不适用)?\s*/u, "").trim();
}

function composePointBody(section) {
  const requirement = String(section.requirementText || "").trim();
  const satisfaction = section.satisfaction || "完全满足";
  const response = stripResponsePrefix(section.responseText || "");
  if (!requirement && !response) return "";
  const answer = `应答：${satisfaction}${response ? `\n${response}` : ""}`;
  return [requirement, answer].filter(Boolean).join("\n\n");
}

function updateSectionBodyFromPoint(section) {
  section.responseText = stripResponsePrefix(section.responseText || "");
  section.body = composePointBody(section);
  section.status = section.body.trim() ? "已编写" : "未开篇";
}

async function smartPointResponse(section) {
  const editor = qs("#chapterText");
  const requirementEl = qs("#requirementText");
  const satisfactionEl = qs("#satisfactionSelect");
  const button = qs("#smartResponseBtn");
  const requirement = requirementEl.value.trim();
  const satisfaction = satisfactionEl.value || "完全满足";
  const response = editor.value || "";
  if (!requirement) {
    showToast("请先填写原始需求");
    requirementEl.focus();
    return;
  }
  try {
    button.disabled = true;
    button.textContent = "写作中...";
    showToast("正在进行智能点对点写作");
    const result = await fetch("/api/smart-response", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        title: section.title,
        requirement,
        satisfaction,
        existingResponse: response,
        facts: state.facts,
        scoreRules: state.scoreRules,
        rejectRules: state.rejectRules
      })
    });
    if (!result.ok) throw new Error(await result.text());
    const data = await result.json();
    section.requirementText = requirement;
    section.satisfaction = satisfaction;
    section.responseText = stripResponsePrefix(data.content || "");
    section.isPointResponse = true;
    updateSectionBodyFromPoint(section);
    saveLocal();
    renderWrite();
    renderReview();
    renderExport();
    showToast(data.aiConfigured ? "智能点对点写作完成" : "已生成本地模板应答");
  } catch (error) {
    showToast(`智能点对点写作失败：${error.message || error}`);
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = "智能点对点写作";
    }
  }
}

function addSection() {
  const section = { id: `section-${Date.now()}`, title: "新增章节", requirementText: "", satisfaction: "完全满足", responseText: "", body: "", images: [] };
  state.sections.push(section);
  activeSectionId = section.id;
  saveLocal();
  render();
}

function deleteSection(id) {
  if (state.sections.length <= 1) {
    showToast("至少保留一个章节");
    return;
  }
  state.sections = state.sections.filter((section) => section.id !== id);
  activeSectionId = state.sections[0].id;
  saveLocal();
  render();
}

function bindOpenButtons() {
  qsa("[data-open-id]").forEach((button) => {
    button.addEventListener("click", () => {
      activeSectionId = button.dataset.openId;
      saveLocal();
      const isWriteView = qs("#write")?.classList.contains("active");
      if (!isWriteView) {
        switchView("write");
        renderOutline();
      }
      renderWrite();
    });
  });
}

function bindNextButtons() {
  qsa("[data-next]").forEach((button) => button.addEventListener("click", () => switchView(button.dataset.next)));
}

function addImage(event, section) {
  const file = event.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    section.images = normalizeImages(section.images);
    section.images.push({ src: reader.result, name: file.name || `章节图片-${section.images.length + 1}.png` });
    saveLocal();
    renderWrite();
    renderSideStatus();
    showToast("图片已加入当前章节");
  };
  reader.readAsDataURL(file);
}

function addImageFromInput(section) {
  const input = qs("#imageInput");
  const file = input.files?.[0];
  if (!file) {
    showToast("请选择图片文件");
    return;
  }
  const customName = qs("#imageNameInput").value.trim();
  addImageFile(section, file, customName || file.name || `章节图片-${section.images.length + 1}.png`);
}

function bindPasteImage(section) {
  const zone = qs("#pasteImageZone");
  if (!zone) return;
  zone.addEventListener("click", () => zone.focus());
  zone.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      zone.focus();
      showToast("已聚焦图片粘贴框，请按 Ctrl+V 粘贴图片");
    }
  });
  zone.addEventListener("paste", (event) => pasteImageFromClipboard(event, section));
  document.addEventListener("paste", (event) => {
    if (document.body.dataset.activeView !== "write") return;
    const activeElement = document.activeElement;
    const isEditor = activeElement?.id === "chapterText" || activeElement?.id === "chapterName" || activeElement?.id === "imageNameInput";
    if (!isEditor && activeElement !== zone) return;
    const activeSection = findSection(activeSectionId) || section;
    pasteImageFromClipboard(event, activeSection);
  });
}

function pasteImageFromClipboard(event, section) {
  if (event.__bidImageHandled) return;
  const items = [...(event.clipboardData?.items || [])];
  const imageItem = items.find((item) => item.type.startsWith("image/"));
  if (!imageItem) return;
  event.__bidImageHandled = true;
  event.preventDefault();
  const file = imageItem.getAsFile();
  if (!file) {
    showToast("剪贴板中没有可用图片");
    return;
  }
  const customName = qs("#imageNameInput")?.value.trim();
  const ext = file.type.split("/")[1] || "png";
  const name = customName || `粘贴图片-${new Date().toISOString().replace(/[:.]/g, "-")}.${ext}`;
  addImageFile(section, file, name, "图片已从剪贴板加入当前章节");
}

async function readClipboardImage(section) {
  if (!navigator.clipboard?.read) {
    showToast("当前浏览器不支持主动读取剪贴板，请点击粘贴框后按 Ctrl+V");
    return;
  }
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const imageType = item.types.find((type) => type.startsWith("image/"));
      if (!imageType) continue;
      const blob = await item.getType(imageType);
      const ext = imageType.split("/")[1] || "png";
      const customName = qs("#imageNameInput")?.value.trim();
      const file = new File([blob], customName || `剪贴板图片-${new Date().toISOString().replace(/[:.]/g, "-")}.${ext}`, { type: imageType });
      addImageFile(section, file, file.name, "图片已从剪贴板读取并加入当前章节");
      return;
    }
    showToast("剪贴板中没有图片");
  } catch (error) {
    showToast("无法读取剪贴板，请点击粘贴框后按 Ctrl+V");
  }
}

function addImageFile(section, file, name, message = "图片已加入当前章节") {
  const reader = new FileReader();
  reader.onload = () => {
    section.images = normalizeImages(section.images);
    section.images.push({ src: reader.result, name, savedAt: currentTimeText() });
    saveLocal();
    renderWrite();
    renderSideStatus();
    renderExport();
    showToast(message);
  };
  reader.readAsDataURL(file);
}

function deleteImage(section, index) {
  section.images = normalizeImages(section.images).filter((_, itemIndex) => itemIndex !== index);
  saveLocal();
  renderWrite();
  renderSideStatus();
  renderExport();
  showToast("图片已删除");
}

function saveImageName(section, index) {
  const input = qs(`[data-image-name="${index}"]`);
  const name = input?.value.trim();
  if (!name) {
    showToast("图片名称不能为空");
    input?.focus();
    return;
  }
  section.images = normalizeImages(section.images);
  if (!section.images[index]) return;
  section.images[index].name = name;
  section.images[index].savedAt = currentTimeText();
  saveLocal();
  renderWrite();
  renderExport();
  showToast("图片名称已保存");
}

function currentTimeText() {
  const now = new Date();
  const hour = String(now.getHours()).padStart(2, "0");
  const minute = String(now.getMinutes()).padStart(2, "0");
  return `${hour}:${minute}`;
}

function buildChecks() {
  const allText = state.sections.map((section) => `${section.title}\n${section.body}`).join("\n");
  return [
    {
      level: state.sections.length >= 8 ? "pass" : "warn",
      label: state.sections.length >= 8 ? "通过" : "提示",
      title: "目录完整性",
      note: state.sections.length >= 8 ? "目录已覆盖主要应标章节。" : "建议至少覆盖技术、实施、团队、运维、安全和附件。"
    },
    {
      level: /报价|总价|万元/.test(allText) ? "fail" : "pass",
      label: /报价|总价|万元/.test(allText) ? "风险" : "通过",
      title: "报价泄露检查",
      note: /报价|总价|万元/.test(allText) ? "正文中出现价格相关词，请确认是否应移至价格文件。" : "未发现明显价格敏感词。"
    },
    {
      level: /运维|售后|7x24/.test(allText) ? "pass" : "warn",
      label: /运维|售后|7x24/.test(allText) ? "通过" : "提示",
      title: "运维服务覆盖",
      note: "检查是否覆盖响应时间、现场支持、巡检和安全问题处理。"
    },
    {
      level: /安全|合规|等保|国产化/.test(allText) ? "pass" : "warn",
      label: /安全|合规|等保|国产化/.test(allText) ? "通过" : "提示",
      title: "安全合规覆盖",
      note: "建议明确权限、审计、加密、备份、等保和国产化适配。"
    },
    {
      level: state.sections.some((section) => normalizeImages(section.images).length) ? "pass" : "warn",
      label: state.sections.some((section) => normalizeImages(section.images).length) ? "通过" : "提示",
      title: "图片/图示材料",
      note: "建议至少补充架构图、实施计划图或流程图。"
    }
  ];
}

function projectPayload() {
  return {
    importedFile: state.importedFile,
    templateFile: state.templateFile,
    projectName: state.projectName,
    projectCode: state.projectCode,
    openTime: state.openTime,
    facts: state.facts,
    scoreRules: state.scoreRules,
    rejectRules: state.rejectRules,
    sections: state.sections.map((section) => ({ ...section, images: normalizeImages(section.images), tables: normalizeTables(section.tables) }))
  };
}

function scoreTable() {
  return `
    <table>
      <thead><tr><th>评分项</th><th>分值</th><th>应答重点</th></tr></thead>
      <tbody>
        ${state.scoreRules.map((rule) => `<tr><td>${escapeHtml(rule.item)}</td><td>${escapeHtml(rule.score)}</td><td>${escapeHtml(rule.requirement)}</td></tr>`).join("")}
      </tbody>
    </table>
  `;
}

function documentHtml(full) {
  const body = `
    <h1>${escapeHtml(state.projectName || "应标文件")}</h1>
    ${state.sections.map((section, index) => `
      <h2>${index + 1}. ${escapeHtml(section.title)}</h2>
      ${isPointResponseSection(section) ? sectionPointHtml(section) : section.body.split("\n").filter(Boolean).map((line) => `<p>${escapeHtml(line)}</p>`).join("") || "<p>（待补充）</p>"}
      ${normalizeTables(section.tables).map((table) => previewTable(table)).join("")}
      ${normalizeImages(section.images).map((image) => `<p><img src="${image.src}" style="max-width:520px;max-height:320px;border:1px solid #dce3e8" /><br><small>${escapeHtml(image.name)}</small></p>`).join("")}
    `).join("")}
  `;
  if (!full) return body;
  return `<!doctype html><html><head><meta charset="UTF-8"><title>应标文件</title></head><body>${body}</body></html>`;
}

function sectionPointHtml(section) {
  const parsed = splitRequirementAndResponse(section.body || "");
  const requirement = section.requirementText ?? parsed.requirement;
  const satisfaction = section.satisfaction || parsed.satisfaction || "完全满足";
  const response = section.responseText ?? parsed.response;
  if (!requirement && !response) return "<p>（待补充）</p>";
  return `
    ${String(requirement || "").split("\n").filter(Boolean).map((line) => `<p>${escapeHtml(line)}</p>`).join("")}
    <p class="response-line"><u>应答：${escapeHtml(satisfaction)}</u></p>
    ${String(response || "").split("\n").filter(Boolean).map((line) => `<p class="response-line"><u>${escapeHtml(stripResponsePrefix(line))}</u></p>`).join("")}
  `;
}

function previewTable(table) {
  return `
    <table border="1" cellspacing="0" cellpadding="6" style="border-collapse:collapse;width:100%;margin:12px 0">
      <tbody>
        ${table.rows.map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`).join("")}
      </tbody>
    </table>
  `;
}

function switchView(id) {
  document.body.dataset.activeView = id;
  qsa(".view").forEach((view) => view.classList.toggle("active", view.id === id));
  qsa(".step").forEach((step) => step.classList.toggle("active", step.dataset.view === id));
}

function updateCountdown() {
  const el = qs("#countdownText");
  const date = parseChineseDate(state.openTime);
  if (!date) {
    el.textContent = "待识别";
    return;
  }
  const diff = date.getTime() - Date.now();
  if (diff <= 0) {
    el.textContent = "已到期";
    return;
  }
  const days = Math.floor(diff / 86400000);
  const hours = Math.floor((diff % 86400000) / 3600000);
  const minutes = Math.floor((diff % 3600000) / 60000);
  el.textContent = `${days}天 ${hours}时 ${minutes}分`;
}

function parseChineseDate(value) {
  if (!value) return null;
  const text = String(value);
  let match = text.match(/(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})[日\s]*(\d{1,2})[:：时](\d{1,2})?/);
  if (!match) return null;
  const [, y, m, d, h, min = "0"] = match;
  return new Date(Number(y), Number(m) - 1, Number(d), Number(h), Number(min));
}

function factValue(facts, label) {
  return (facts || []).find(([key]) => key === label)?.[1] || "";
}

function findSection(id) {
  return state.sections.find((section) => section.id === id);
}

function showToast(message) {
  const toast = qs("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove("show"), 2200);
}

function resetProject() {
  localStorage.removeItem(STORAGE_KEY);
  state = loadState();
  activeSectionId = state.sections[0].id;
  render();
  showToast("项目已重置");
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

qsa(".step").forEach((button) => button.addEventListener("click", () => switchView(button.dataset.view)));
qs("#saveBtn").addEventListener("click", saveProject);
qs("#exportTopBtn").addEventListener("click", () => {
  switchView("export");
  renderExport();
});

document.body.dataset.activeView = "import";
render();
setInterval(updateCountdown, 60000);
