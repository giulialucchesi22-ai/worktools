from __future__ import annotations

import base64
import cgi
import json
import mimetypes
import os
import re
import shutil
import subprocess
import tempfile
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
from pathlib import Path
from urllib.parse import quote, unquote
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parent
UPLOAD_DIR = ROOT / "_uploads"
PROJECT_DIR = ROOT / "_projects"
PROJECT_FILE = PROJECT_DIR / "current_project.json"
TEMPLATE_DIR = ROOT / "_templates"
TEMPLATE_FILE = TEMPLATE_DIR / "current_template.docx"
TEMPLATE_META_FILE = TEMPLATE_DIR / "current_template.json"
TEMPLATE_MEDIA_DIR = TEMPLATE_DIR / "media"

UPLOAD_DIR.mkdir(exist_ok=True)
PROJECT_DIR.mkdir(exist_ok=True)
TEMPLATE_DIR.mkdir(exist_ok=True)
TEMPLATE_MEDIA_DIR.mkdir(exist_ok=True)


def clean_text(value: str) -> str:
    value = value.replace("\x00", " ")
    value = re.sub(r"[ \t\r\f\v]+", " ", value)
    value = re.sub(r"\n{3,}", "\n\n", value)
    return value.strip()


def normalize_filename(filename: str) -> str:
    filename = Path(filename or "uploaded").name
    filename = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", filename).strip() or "uploaded"
    return filename[:120]


def save_uploaded_field(field, allowed_suffixes: set[str], dest_dir: Path, fixed_name: str | None = None) -> Path:
    if field is None or not getattr(field, "filename", ""):
        raise RuntimeError("未收到文件。")
    filename = normalize_filename(field.filename)
    suffix = Path(filename).suffix.lower()
    if suffix not in allowed_suffixes:
        raise RuntimeError(f"仅支持 {', '.join(sorted(allowed_suffixes))} 文件。")
    saved = dest_dir / (fixed_name or filename)
    if fixed_name is None:
        counter = 1
        while saved.exists():
            saved = dest_dir / f"{Path(filename).stem}_{counter}{suffix}"
            counter += 1
    with saved.open("wb") as target:
        shutil.copyfileobj(field.file, target)
    return saved


def read_multipart(headers, rfile):
    return cgi.FieldStorage(
        fp=rfile,
        headers=headers,
        environ={
            "REQUEST_METHOD": "POST",
            "CONTENT_TYPE": headers.get("Content-Type"),
            "CONTENT_LENGTH": headers.get("Content-Length", "0"),
        },
    )


def paragraph_outline_level(paragraph) -> int | None:
    try:
        p_pr = paragraph._p.pPr
        if p_pr is not None and p_pr.outlineLvl is not None:
            return int(p_pr.outlineLvl.val)
    except Exception:
        return None
    return None


def length_to_pt(value) -> float | None:
    if value is None:
        return None
    try:
        return round(float(value.pt), 2)
    except Exception:
        return None


def enum_value(value) -> str | None:
    if value is None:
        return None
    try:
        return str(value).split(".")[-1]
    except Exception:
        return str(value)


def color_value(font) -> str | None:
    try:
        if font.color and font.color.rgb:
            return str(font.color.rgb)
    except Exception:
        return None
    return None


def paragraph_style_params(paragraph) -> dict:
    style = paragraph.style
    style_font = getattr(style, "font", None)
    style_pf = getattr(style, "paragraph_format", None)
    run_font = paragraph.runs[0].font if paragraph.runs else None

    def first_attr(attr: str):
        for source in (run_font, style_font):
            if source is not None:
                value = getattr(source, attr, None)
                if value is not None:
                    return value
        return None

    return {
        "styleName": getattr(style, "name", "") or "",
        "alignment": enum_value(paragraph.alignment or (style_pf.alignment if style_pf else None)),
        "leftIndentPt": length_to_pt(paragraph.paragraph_format.left_indent or (style_pf.left_indent if style_pf else None)),
        "firstLineIndentPt": length_to_pt(paragraph.paragraph_format.first_line_indent or (style_pf.first_line_indent if style_pf else None)),
        "spaceBeforePt": length_to_pt(paragraph.paragraph_format.space_before or (style_pf.space_before if style_pf else None)),
        "spaceAfterPt": length_to_pt(paragraph.paragraph_format.space_after or (style_pf.space_after if style_pf else None)),
        "lineSpacing": str(paragraph.paragraph_format.line_spacing or (style_pf.line_spacing if style_pf else "") or ""),
        "fontName": str(first_attr("name") or ""),
        "eastAsia": paragraph._element.xpath("string(.//*[local-name()='rFonts']/@*[local-name()='eastAsia'])") or "",
        "sizePt": length_to_pt(first_attr("size")),
        "bold": bool(first_attr("bold")) if first_attr("bold") is not None else False,
        "italic": bool(first_attr("italic")) if first_attr("italic") is not None else False,
        "underline": bool(first_attr("underline")) if first_attr("underline") is not None else False,
        "color": color_value(run_font) or color_value(style_font) or "",
    }


def table_style_params(table) -> dict:
    style = table.style
    return {
        "styleName": getattr(style, "name", "") or "Normal Table",
        "alignment": "",
        "leftIndentPt": None,
        "firstLineIndentPt": None,
        "spaceBeforePt": None,
        "spaceAfterPt": None,
        "lineSpacing": "",
        "fontName": "",
        "eastAsia": "",
        "sizePt": None,
        "bold": False,
        "italic": False,
        "underline": False,
        "color": "",
    }


def iter_document_blocks(doc):
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    for child in doc.element.body.iterchildren():
        tag = child.tag.rsplit("}", 1)[-1]
        if tag == "p":
            yield "paragraph", Paragraph(child, doc)
        elif tag == "tbl":
            yield "table", Table(child, doc)


def table_to_data(table, index: int) -> dict:
    rows: list[list[str]] = []
    for row in table.rows:
        rows.append([clean_text(cell.text) for cell in row.cells])
    return {
        "id": f"table-{index}",
        "name": f"表格 {index}",
        "rows": rows,
        "styleName": getattr(table.style, "name", "") or "Normal Table",
        "tableFormat": table_style_params(table),
        "savedAt": "源文件",
    }


def save_template_image(part, paragraph_index: int, image_index: int) -> dict:
    content_type = getattr(part, "content_type", "") or "image/png"
    ext = mimetypes.guess_extension(content_type) or ".png"
    filename = f"template-{paragraph_index:04d}-{image_index:02d}{ext}"
    target = TEMPLATE_MEDIA_DIR / filename
    target.write_bytes(part.blob)
    return {
        "src": f"/_templates/media/{filename}",
        "name": filename,
        "contentType": content_type,
    }


def paragraph_images(paragraph, index: int) -> list[dict]:
    images: list[dict] = []
    blips = paragraph._element.xpath(".//*[local-name()='blip']")
    for image_index, blip in enumerate(blips, 1):
        rid = blip.get("{http://schemas.openxmlformats.org/officeDocument/2006/relationships}embed")
        if not rid:
            continue
        part = paragraph.part.related_parts.get(rid)
        if not part:
            continue
        images.append(save_template_image(part, index, image_index))
    return images


def is_caption(text: str) -> bool:
    return bool(re.match(r"^(图|表|Figure|Table)\s*[\d一二三四五六七八九十.-]*[:：、.\s]", text, re.I))


def is_image_name_text(text: str) -> bool:
    if not text:
        return False
    if len(text) > 80:
        return False
    if re.search(r"[。；;？！?!]$", text):
        return False
    return True


def ps_quote(value: str) -> str:
    return value.replace("'", "''")


def extract_heading_pages_with_word(path: Path) -> dict[int, str]:
    """Return Word paragraph index -> rendered page number using local Word COM when available."""
    if not shutil.which("powershell"):
        return {}
    with tempfile.TemporaryDirectory(prefix="bid_pages_") as tmp:
        output = Path(tmp) / "heading_pages.json"
        source = str(path.resolve())
        script = f"""
$ErrorActionPreference = 'Stop'
$word = $null
$doc = $null
try {{
  $word = New-Object -ComObject Word.Application
  $word.Visible = $false
  $doc = $word.Documents.Open('{ps_quote(source)}', $false, $true)
  $doc.Repaginate()
  $items = @()
  for ($i = 1; $i -le $doc.Paragraphs.Count; $i++) {{
    $p = $doc.Paragraphs.Item($i)
    $text = ($p.Range.Text -replace "`r|`a", "").Trim()
    if (-not $text) {{ continue }}
    $styleName = ''
    try {{ $styleName = $p.Range.Style.NameLocal }} catch {{}}
    $outline = 10
    try {{ $outline = [int]$p.OutlineLevel }} catch {{}}
    $page = $p.Range.Information(3)
    $items += [pscustomobject]@{{ index = $i; page = [string]$page }}
  }}
  $items | ConvertTo-Json -Depth 4 | Out-File -FilePath '{ps_quote(str(output))}' -Encoding UTF8
}} finally {{
  if ($doc -ne $null) {{ $doc.Close([ref]0) | Out-Null }}
  if ($word -ne $null) {{ $word.Quit() | Out-Null }}
}}
"""
        try:
            completed = subprocess.run(
                ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script],
                capture_output=True,
                text=True,
                timeout=120,
            )
            if completed.returncode != 0 or not output.exists():
                return {}
            raw = output.read_text(encoding="utf-8-sig").strip()
            if not raw:
                return {}
            data = json.loads(raw)
            if isinstance(data, dict):
                data = [data]
            pages: dict[int, str] = {}
            for item in data:
                try:
                    pages[int(item.get("index"))] = str(item.get("page") or "")
                except Exception:
                    continue
            return pages
        except Exception:
            return {}


def looks_like_heading(text: str) -> bool:
    if len(text) > 90:
        return False
    patterns = [
        r"^第[一二三四五六七八九十百]+[章节篇部分]",
        r"^[一二三四五六七八九十]+[、.．]",
        r"^\d+(?:[.．、]\d+)*[.．、]?\s*\S+",
        r"^(项目|总体|技术|商务|实施|服务|运维|安全|培训|附件|响应|目录)",
    ]
    return any(re.search(pattern, text) for pattern in patterns)


def infer_heading_level(text: str, style_name: str, outline_level: int | None) -> int:
    if outline_level is not None:
        return max(1, min(6, outline_level + 1))
    match = re.search(r"heading\s*(\d+)", style_name, re.I)
    if match:
        return max(1, min(6, int(match.group(1))))
    if re.match(r"^第[一二三四五六七八九十百]+[章节篇部分]", text) or re.match(r"^[一二三四五六七八九十]+[、.．]", text):
        return 1
    if re.match(r"^\d+(?:[.．]\d+){3,}", text):
        return 5
    if re.match(r"^\d+(?:[.．]\d+){2,}", text):
        return 4
    if re.match(r"^\d+(?:[.．]\d+){1,}", text):
        return 3
    if re.match(r"^\d+[、.．]", text):
        return 2
    return 1


def extract_template_outline(path: Path) -> list[dict]:
    from docx import Document

    doc = Document(str(path))
    fallback_table = doc.tables[0] if doc.tables else None
    table_format = table_style_params(fallback_table) if fallback_table is not None else {
        "styleName": "Normal Table",
        "alignment": "",
        "leftIndentPt": None,
        "firstLineIndentPt": None,
        "spaceBeforePt": None,
        "spaceAfterPt": None,
        "lineSpacing": "",
        "fontName": "",
        "eastAsia": "",
        "sizePt": None,
        "bold": False,
        "italic": False,
        "underline": False,
        "color": "",
    }
    sections: list[dict] = []
    fallback: list[dict] = []
    seen: set[str] = set()
    current: dict | None = None
    last_image: dict | None = None
    first_body_format: dict | None = None
    table_index = 0
    heading_pages = extract_heading_pages_with_word(path)
    paragraph_counter = 0
    has_word_headings = False
    for paragraph in doc.paragraphs:
        raw_style_name = getattr(paragraph.style, "name", "") or ""
        style_name = raw_style_name.lower()
        if clean_text(paragraph.text) and (style_name.startswith("heading") or "标题" in style_name or paragraph_outline_level(paragraph) is not None):
            has_word_headings = True
            break

    for block_index, (block_type, block) in enumerate(iter_document_blocks(doc), 1):
        if block_type == "table":
            table_index += 1
            if current is not None:
                table_data = table_to_data(block, table_index)
                current.setdefault("tables", []).append(table_data)
                current["tableStyle"] = table_data.get("styleName") or current.get("tableStyle") or "Normal Table"
                current["tableFormat"] = table_data.get("tableFormat") or current.get("tableFormat") or table_format
                current["status"] = "已编写"
            continue

        paragraph = block
        paragraph_counter += 1
        paragraph_index = paragraph_counter
        text = clean_text(paragraph.text)
        raw_style_name = getattr(paragraph.style, "name", "") or ""
        style_name = raw_style_name.lower()
        outline_level = paragraph_outline_level(paragraph)
        has_heading_style = style_name.startswith("heading") or "标题" in style_name or outline_level is not None
        looks_like_numbered_heading = (not has_word_headings) and looks_like_heading(text) and not re.search(r"[。；;，,]$", text)
        is_heading = bool(text) and (has_heading_style or looks_like_numbered_heading)
        if is_heading and is_caption(text) and not has_heading_style:
            is_heading = False

        if is_heading and text not in seen:
            current = {
                "title": text[:120],
                "level": infer_heading_level(text, style_name, outline_level),
                "headingStyle": raw_style_name or "Heading",
                "bodyStyle": "Normal",
                "tableStyle": table_format.get("styleName") or "Normal Table",
                "headingFormat": paragraph_style_params(paragraph),
                "bodyFormat": None,
                "tableFormat": table_format,
                "page": heading_pages.get(paragraph_index, ""),
                "paragraphIndex": paragraph_index,
                "status": "未开篇",
                "body": "",
                "images": [],
                "tables": [],
            }
            sections.append(current)
            seen.add(text)
            last_image = None
            if len(sections) >= 80:
                break
            continue

        if current is None:
            if text and len(text) <= 60 and looks_like_heading(text) and text not in seen:
                fallback.append({
                    "title": text[:120],
                    "level": infer_heading_level(text, style_name, outline_level),
                    "headingStyle": raw_style_name or "Heading",
                    "bodyStyle": "Normal",
                    "tableStyle": table_format.get("styleName") or "Normal Table",
                    "headingFormat": paragraph_style_params(paragraph),
                    "bodyFormat": None,
                    "tableFormat": table_format,
                    "page": heading_pages.get(paragraph_index, ""),
                    "paragraphIndex": paragraph_index,
                    "status": "未开篇",
                    "body": "",
                    "images": [],
                    "tables": [],
                })
                seen.add(text)
            continue

        images = paragraph_images(paragraph, paragraph_index)
        if images:
            current["images"].extend(images)
            last_image = current["images"][-1]

        if not text:
            continue

        if last_image and (is_caption(text) or is_image_name_text(text)):
            last_image["name"] = text[:120]
            last_image["savedAt"] = "源文件"
            last_image = None
            continue

        current["body"] = f"{current['body']}\n{text}".strip()
        current["status"] = "已编写"
        body_format = paragraph_style_params(paragraph)
        if first_body_format is None:
            first_body_format = body_format
        if current.get("bodyFormat") is None:
            current["bodyFormat"] = body_format
            current["bodyStyle"] = body_format.get("styleName") or "Normal"

    default_body_format = first_body_format or {
        "styleName": "Normal",
        "alignment": None,
        "leftIndentPt": None,
        "firstLineIndentPt": None,
        "spaceBeforePt": None,
        "spaceAfterPt": None,
        "lineSpacing": "",
        "fontName": "",
        "eastAsia": "",
        "sizePt": None,
        "bold": False,
        "italic": False,
        "underline": False,
        "color": "",
    }

    for section in sections:
        section["bodyFormat"] = section.get("bodyFormat") or default_body_format
        section["bodyStyle"] = section["bodyFormat"].get("styleName") or section.get("bodyStyle") or "Normal"
        section["imageCount"] = len(section.get("images", []))
        section["tableCount"] = len(section.get("tables", []))
        if section.get("body") or section["imageCount"] or section["tableCount"]:
            section["status"] = "已编写"

    if sections:
        return sections

    for item in fallback[:40]:
        item["bodyFormat"] = item.get("bodyFormat") or default_body_format
        item["tableFormat"] = item.get("tableFormat") or table_format
    return fallback[:40]


def extract_docx(path: Path) -> str:
    from docx import Document

    doc = Document(str(path))
    parts: list[str] = []
    for paragraph in doc.paragraphs:
        text = clean_text(paragraph.text)
        if text:
            parts.append(text)
    for table_index, table in enumerate(doc.tables, 1):
        parts.append(f"\n[表格 {table_index}]")
        for row in table.rows:
            cells = [clean_text(cell.text).replace("\n", " / ") for cell in row.cells]
            if any(cells):
                parts.append("\t".join(cells))
    return clean_text("\n".join(parts))


def extract_doc(path: Path) -> str:
    if not shutil.which("powershell"):
        raise RuntimeError(".doc 解析需要 Windows PowerShell 和本机 Word。")

    with tempfile.TemporaryDirectory(prefix="bid_doc_") as tmp:
        tmp_dir = Path(tmp)
        src = tmp_dir / "input.doc"
        txt = tmp_dir / "output.txt"
        shutil.copy2(path, src)
        script = f"""
$ErrorActionPreference='Stop'
$word=$null
try {{
  $word=New-Object -ComObject Word.Application
  $word.Visible=$false
  $doc=$word.Documents.Open('{src}', $false, $true)
  $doc.SaveAs([ref]'{txt}', [ref]7)
  $doc.Close([ref]0)
}} finally {{
  if ($word -ne $null) {{ $word.Quit() | Out-Null }}
}}
"""
        completed = subprocess.run(
            ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script],
            capture_output=True,
            text=True,
            timeout=90,
        )
        if completed.returncode != 0 and not txt.exists():
            raise RuntimeError(completed.stderr.strip() or ".doc 转换失败")
        data = txt.read_bytes()
        for encoding in ("utf-8", "gb18030", "utf-16"):
            try:
                return clean_text(data.decode(encoding))
            except UnicodeDecodeError:
                continue
        return clean_text(data.decode("gb18030", errors="ignore"))


def extract_pdf(path: Path) -> str:
    try:
        from pypdf import PdfReader
    except Exception as exc:
        raise RuntimeError("当前环境缺少 pypdf，暂不能解析 PDF。请先使用 Word 文件，或安装 pypdf。") from exc

    reader = PdfReader(str(path))
    parts = []
    for index, page in enumerate(reader.pages, 1):
        parts.append(f"\n\n===== PAGE {index} =====\n{page.extract_text() or ''}")
    return clean_text("\n".join(parts))


def extract_text(path: Path) -> str:
    suffix = path.suffix.lower()
    if suffix == ".docx":
        return extract_docx(path)
    if suffix == ".doc":
        return extract_doc(path)
    if suffix == ".pdf":
        return extract_pdf(path)
    raise RuntimeError("仅支持 .doc、.docx、.pdf 文件。")


def meaningful_lines(text: str) -> list[str]:
    return [clean_text(line) for line in text.splitlines() if clean_text(line)]


def find_first(patterns: list[str], text: str, default: str = "未识别") -> str:
    for pattern in patterns:
        match = re.search(pattern, text, re.I)
        if match:
            return clean_text(match.group(1) if match.groups() else match.group(0))[:240]
    return default


def find_line(keywords: list[str], text: str, default: str = "未识别") -> str:
    for line in meaningful_lines(text):
        if any(keyword in line for keyword in keywords):
            return line[:240]
    return default


def collect_lines(keywords: list[str], text: str, limit: int = 12) -> list[str]:
    found: list[str] = []
    for line in meaningful_lines(text):
        if len(line) < 6:
            continue
        if any(keyword in line for keyword in keywords) and line not in found:
            found.append(line[:260])
        if len(found) >= limit:
            break
    return found


def parse_score_rules(text: str) -> list[dict[str, str]]:
    lines = collect_lines(["得分", "评分", "分值", "价格", "商务", "技术", "实施", "运维", "团队"], text, 18)
    rules: list[dict[str, str]] = []
    for line in lines:
        score = find_first([r"(\d+(?:\.\d+)?)\s*分"], line, "待识别")
        item = re.sub(r"[:：].*$", "", line)
        item = item[:28] if len(item) > 28 else item
        rules.append({"item": item, "score": score, "requirement": line})
    return rules or [
        {"item": "价格得分", "score": "待识别", "requirement": "未自动识别到价格评分规则。"},
        {"item": "商务得分", "score": "待识别", "requirement": "未自动识别到商务评分规则。"},
        {"item": "技术得分", "score": "待识别", "requirement": "未自动识别到技术评分规则。"},
    ]


def build_outline(text: str) -> list[str]:
    base = [
        "项目理解与需求分析",
        "总体技术方案",
        "软件功能模块设计",
        "系统集成与部署方案",
        "项目实施计划",
        "项目团队与人员安排",
        "运维及售后服务方案",
        "安全合规与国产化适配",
        "培训方案",
        "附件与证据材料清单",
    ]
    if "大模型" in text and "大模型服务方案" not in base:
        base.insert(4, "大模型服务与算法调优方案")
    if "国产" in text and "安全合规与国产化适配" not in base:
        base.append("国产化环境适配方案")
    return base


def analyze_text(text: str, filename: str) -> dict:
    project_name = find_first(
        [
            r"项目名称[：:\s]+([^\n；;]+)",
            r"采购项目名称[：:\s]+([^\n；;]+)",
            r"招标项目[：:\s]+([^\n；;]+)",
            r"([^\n]{4,80}(?:项目|采购项目))",
        ],
        text,
        Path(filename).stem,
    )
    project_code = find_first(
        [
            r"招标编号[：:\s]+([A-Za-z0-9_\-\/]+)",
            r"项目编号[：:\s]+([A-Za-z0-9_\-\/]+)",
            r"采购编号[：:\s]+([A-Za-z0-9_\-\/]+)",
        ],
        text,
        "未识别",
    )
    open_time = find_first(
        [
            r"(\d{4}[-/年]\d{1,2}[-/月]\d{1,2}[日\s]+\d{1,2}[:：时]\d{1,2})",
            r"开标时间[：:\s]*([^\n]+)",
            r"投标截止时间[：:\s]*([^\n]+)",
        ],
        text,
    )
    price_limit = find_line(["最高限价", "最高投标限价", "预算金额"], text)
    guarantee = find_line(["投标保证金", "保证保险"], text)
    evaluation = find_line(["综合评分法", "最低评标价法", "评标方法"], text)

    reject_rules = collect_lines(["否决", "废标", "无效投标", "不得", "不接受", "实质性", "★", "星号"], text, 16)
    if not reject_rules:
        reject_rules = ["未自动识别到明确废标项，请人工复核招标文件中的否决条款、星号条款和实质性要求。"]

    facts = [
        ["项目名称", project_name],
        ["招标编号", project_code],
        ["开标时间", open_time],
        ["最高限价", price_limit],
        ["投标保证金", guarantee],
        ["评标方法", evaluation],
        ["文件名称", filename],
        ["提取字数", f"{len(text)}字"],
    ]
    return {
        "filename": filename,
        "projectName": project_name,
        "facts": facts,
        "scoreRules": parse_score_rules(text),
        "rejectRules": reject_rules,
        "outline": build_outline(text),
        "textLength": len(text),
    }


def data_url_to_bytes(data_url: str) -> bytes:
    if "," not in data_url:
        return b""
    return base64.b64decode(data_url.split(",", 1)[1])


def image_source_to_bytes(src: str) -> bytes:
    if not src:
        return b""
    if src.startswith("data:"):
        return data_url_to_bytes(src)
    if src.startswith("/"):
        path = (ROOT / src.lstrip("/")).resolve()
        try:
            path.relative_to(ROOT)
        except ValueError:
            return b""
        return path.read_bytes() if path.exists() else b""
    path = Path(src)
    if path.is_absolute() and path.exists():
        return path.read_bytes()
    return b""


def split_point_response_text(text: str) -> tuple[str, str, str]:
    raw = clean_text(text or "")
    if not raw:
        return "", "完全满足", ""
    match = re.search(r"(?:^|\n)应答[:：]\s*(完全满足|部分满足|不满足|满足|不适用)?\s*([\s\S]*)", raw)
    if not match:
        return raw, "完全满足", ""
    return raw[:match.start()].strip(), match.group(1) or "完全满足", match.group(2).strip()


def section_point_parts(section: dict) -> tuple[str, str, str]:
    parsed_requirement, parsed_satisfaction, parsed_response = split_point_response_text(section.get("body") or "")
    requirement = section.get("requirementText")
    satisfaction = section.get("satisfaction") or parsed_satisfaction or "完全满足"
    response = section.get("responseText")
    return (
        clean_text(requirement if requirement is not None else parsed_requirement),
        clean_text(satisfaction),
        clean_text(response if response is not None else parsed_response),
    )


def is_point_response_section(section: dict) -> bool:
    _, _, parsed_response = split_point_response_text(section.get("body") or "")
    has_response = bool(section.get("isPointResponse") or parsed_response or clean_text(section.get("responseText") or ""))
    if not has_response:
        return False
    title = clean_text(section.get("title") or "")
    level = int(section.get("level") or 1)
    if re.match(r"^(项目背景|业务需求|一般性业务需求|个性化业务需求|需求分析和应答情况|技术方案|数据洞察与运营|后台配置与管理|技术需求|安全要求|采购服务内容|运维服务内容|运维服务要求)$", title):
        return False
    return bool(level >= 5 or re.match(r"^[.．·、]", title) or re.search(r"(承诺函|技术指标|性能要求|付款安排|验收/考核标准)", title))


def build_docx(payload: dict) -> bytes:
    from docx import Document
    from docx.shared import Inches, Pt

    use_template = TEMPLATE_FILE.exists()
    doc = Document(str(TEMPLATE_FILE)) if use_template else Document()
    styles = doc.styles
    if not use_template:
        styles["Normal"].font.name = "宋体"
        styles["Normal"].font.size = Pt(10.5)

    def has_style(name: str) -> bool:
        try:
            styles[name]
            return True
        except Exception:
            return False

    def add_heading_preserved(text: str, level: int = 1):
        style_name = f"Heading {level}"
        if has_style(style_name):
            return doc.add_paragraph(text, style=style_name)
        return doc.add_heading(text, level=level)

    if use_template and doc.paragraphs:
        doc.add_page_break()

    title = payload.get("projectName") or "应标文件"
    p = doc.add_paragraph()
    p.alignment = 1
    run = p.add_run(title)
    run.bold = True
    if not use_template:
        run.font.name = "黑体"
        run.font.size = Pt(20)

    doc.add_paragraph(f"来源文件：{payload.get('importedFile', '')}")
    doc.add_paragraph(f"开标时间：{payload.get('openTime', '')}")
    if use_template:
        doc.add_paragraph(f"格式来源：{payload.get('templateFile') or TEMPLATE_FILE.name}")

    add_heading_preserved("一、核心信息", level=1)
    table = doc.add_table(rows=1, cols=2)
    if has_style("Table Grid"):
        table.style = "Table Grid"
    table.rows[0].cells[0].text = "字段"
    table.rows[0].cells[1].text = "内容"
    for label, value in payload.get("facts", []):
        cells = table.add_row().cells
        cells[0].text = str(label)
        cells[1].text = str(value)

    add_heading_preserved("二、应标目录与正文", level=1)
    for index, section in enumerate(payload.get("sections", []), 1):
        add_heading_preserved(f"{index}. {section.get('title', '')}", level=2)
        if is_point_response_section(section):
            requirement, satisfaction, response = section_point_parts(section)
            for paragraph in requirement.splitlines():
                paragraph = paragraph.strip()
                if paragraph:
                    doc.add_paragraph(paragraph)
            p = doc.add_paragraph()
            run = p.add_run(f"应答：{satisfaction}")
            run.underline = True
            for paragraph in response.splitlines():
                paragraph = paragraph.strip()
                if paragraph:
                    p = doc.add_paragraph()
                    run = p.add_run(paragraph)
                    run.underline = True
        else:
            body = section.get("body") or "（待补充）"
            for paragraph in body.splitlines():
                paragraph = paragraph.strip()
                if paragraph:
                    doc.add_paragraph(paragraph)
        for table_payload in section.get("tables", [])[:12]:
            rows = table_payload.get("rows") or []
            if not rows:
                continue
            col_count = max(len(row) for row in rows) if rows else 0
            if col_count <= 0:
                continue
            table = doc.add_table(rows=len(rows), cols=col_count)
            style_name = table_payload.get("styleName") or section.get("tableStyle") or "Table Grid"
            if has_style(style_name):
                table.style = style_name
            elif has_style("Table Grid"):
                table.style = "Table Grid"
            for row_index, row in enumerate(rows):
                for col_index in range(col_count):
                    table.cell(row_index, col_index).text = str(row[col_index] if col_index < len(row) else "")
        for image in section.get("images", [])[:8]:
            try:
                image_src = image.get("src", "") if isinstance(image, dict) else image
                image_name = image.get("name", "章节相关图片") if isinstance(image, dict) else "章节相关图片"
                img_bytes = image_source_to_bytes(image_src)
                if img_bytes:
                    doc.add_picture(BytesIO(img_bytes), width=Inches(5.2))
                    doc.add_paragraph(f"图：{image_name}")
            except Exception:
                doc.add_paragraph("（图片插入失败，请在Word中手动补充）")

    buffer = BytesIO()
    doc.save(buffer)
    return buffer.getvalue()


def fallback_smart_response(payload: dict) -> str:
    title = clean_text(payload.get("title") or "本条款")
    requirement = clean_text(payload.get("requirement") or "")
    satisfaction = clean_text(payload.get("satisfaction") or "完全满足")
    key_points = collect_lines(["支持", "实现", "具备", "提供", "满足", "覆盖", "识别", "展示", "管理", "对接"], requirement, 5)
    if not key_points and requirement:
        key_points = [requirement[:180]]
    detail = "；".join(point.rstrip("。；;，,、 ") for point in key_points if point.strip()) or title
    if satisfaction == "完全满足":
        first_sentence = f"我方完全响应本条关于“{title}”的相关要求，并将按照招标文件要求提供成熟、稳定、可落地的技术能力和实施服务。"
        middle_sentence = f"针对上述需求，我方方案将重点围绕{detail}等内容进行建设和配置，确保功能设计、系统实现、部署实施、运行维护及验收交付均与招标要求保持一致。"
        closing_sentence = "项目实施过程中，我方将结合采购人业务场景完成需求确认、方案设计、功能配置、联调测试、上线保障和验收支持，并在投标文件、偏离表及后续交付材料中保持一致表述，确保本条款无负偏离响应。"
    elif satisfaction == "部分满足":
        first_sentence = f"我方按部分满足口径响应本条关于“{title}”的相关要求，对已具备和可实施的内容将严格按照招标文件要求落实。"
        middle_sentence = f"针对上述需求，我方方案已覆盖{detail}等相关内容；对未完全覆盖或需进一步明确的部分，将在偏离说明、澄清答复或实施边界中进行准确说明。"
        closing_sentence = "针对需进一步确认或需采购人配合明确的内容，我方将在项目澄清、需求确认及实施设计阶段形成边界说明和补充方案，确保响应内容真实、清晰、可追溯。"
    else:
        first_sentence = f"我方按不满足口径响应本条关于“{title}”的相关要求，并如实说明当前方案与该条款要求之间的差异。"
        middle_sentence = f"经对上述需求中{detail}等内容进行评估，当前方案暂无法完全达到该条款要求，相关差异将在偏离说明中明确列示。"
        closing_sentence = "如采购人允许后续优化或替代方案，我方可在澄清阶段进一步提交调整建议；投标文件中将保持一致表述，避免形成不实承诺。"
    return clean_text(
        f"""应答：{satisfaction}
{first_sentence}
{middle_sentence}
{closing_sentence}"""
    )


def generate_smart_response(payload: dict) -> dict:
    requirement = clean_text(payload.get("requirement") or "")
    if not requirement:
        return {"content": "", "aiConfigured": False}

    api_key = os.getenv("LLM_API_KEY") or os.getenv("OPENAI_API_KEY")
    base_url = (os.getenv("LLM_BASE_URL") or "https://api.openai.com/v1").rstrip("/")
    model = os.getenv("LLM_MODEL") or "gpt-4.1-mini"
    if not api_key:
        return {"content": fallback_smart_response(payload), "aiConfigured": False}

    title = clean_text(payload.get("title") or "当前条款")
    existing = clean_text(payload.get("existingResponse") or "")
    satisfaction = clean_text(payload.get("satisfaction") or "完全满足")
    prompt = {
        "role": "user",
        "content": (
            "请根据招标需求生成投标文件中的点对点应答内容。\n\n"
            "硬性要求：\n"
            f"1. 第一行必须是：应答：{satisfaction}\n"
            "2. 不要出现“AI”“模型认为”“根据您提供”等表述。\n"
            "3. 语气正式、确定、可直接放入技术投标文件。\n"
            "4. 围绕招标需求逐点回应，不要泛泛而谈。\n"
            "5. 不得编造公司名称、资质编号、合同金额、报价、不可验证承诺。\n"
            "6. 不出现价格或报价信息。\n"
            "7. 字数控制在300到600字。\n\n"
            f"当前条款标题：{title}\n\n"
            f"满足度应答：{satisfaction}\n\n"
            f"招标需求原文：\n{requirement[:6000]}\n\n"
            f"已有应答草稿：\n{existing[:2000]}\n\n"
            f"核心信息：\n{json.dumps(payload.get('facts') or [], ensure_ascii=False)[:3000]}\n\n"
            f"评分规则：\n{json.dumps(payload.get('scoreRules') or [], ensure_ascii=False)[:3000]}\n\n"
            f"否决/风险条款：\n{json.dumps(payload.get('rejectRules') or [], ensure_ascii=False)[:3000]}"
        ),
    }
    request_body = {
        "model": model,
        "messages": [
            {"role": "system", "content": "你是资深投标文件编写专家，擅长根据招标需求撰写合规、稳健、可评分的点对点应答。"},
            prompt,
        ],
        "temperature": 0.25,
    }
    req = Request(
        f"{base_url}/chat/completions",
        data=json.dumps(request_body, ensure_ascii=False).encode("utf-8"),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {api_key}"},
        method="POST",
    )
    with urlopen(req, timeout=120) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    content = clean_text(data["choices"][0]["message"]["content"])
    if not re.match(rf"^应答[:：]\s*{re.escape(satisfaction)}", content):
        content = clean_text(f"应答：{satisfaction}\n{content}")
    return {"content": content, "aiConfigured": True}


class Handler(SimpleHTTPRequestHandler):
    def translate_path(self, path: str) -> str:
        path = unquote(path.split("?", 1)[0].split("#", 1)[0])
        if path == "/":
            path = "/index.html"
        return str((ROOT / path.lstrip("/")).resolve())

    def do_GET(self) -> None:
        if self.path == "/api/load":
            self.send_json(json.loads(PROJECT_FILE.read_text(encoding="utf-8")) if PROJECT_FILE.exists() else {})
            return
        if self.path == "/api/template":
            self.send_json(json.loads(TEMPLATE_META_FILE.read_text(encoding="utf-8")) if TEMPLATE_META_FILE.exists() else {})
            return
        super().do_GET()

    def do_POST(self) -> None:
        try:
            if self.path == "/api/analyze":
                self.handle_analyze()
            elif self.path == "/api/import-template":
                self.handle_import_template()
            elif self.path == "/api/save":
                payload = self.read_json()
                PROJECT_FILE.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
                self.send_json({"ok": True, "path": str(PROJECT_FILE)})
            elif self.path == "/api/smart-response":
                self.send_json(generate_smart_response(self.read_json()))
            elif self.path == "/api/export-docx":
                data = build_docx(self.read_json())
                filename = "应标文件框架.docx"
                self.send_response(200)
                self.send_header("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
                self.send_header("Content-Disposition", f"attachment; filename*=UTF-8''{quote(filename)}")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
            else:
                self.send_error(404, "Not found")
        except Exception as exc:
            self.send_response(500)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.end_headers()
            self.wfile.write(str(exc).encode("utf-8"))

    def handle_analyze(self) -> None:
        form = read_multipart(self.headers, self.rfile)
        field = form["file"] if "file" in form else None
        saved = save_uploaded_field(field, {".doc", ".docx", ".pdf"}, UPLOAD_DIR)
        text = extract_text(saved)
        self.send_json(analyze_text(text, saved.name))

    def handle_import_template(self) -> None:
        form = read_multipart(self.headers, self.rfile)
        field = form["file"] if "file" in form else None
        original_name = normalize_filename(getattr(field, "filename", "") if field is not None else "")
        saved = save_uploaded_field(field, {".docx"}, TEMPLATE_DIR, TEMPLATE_FILE.name)
        outline = extract_template_outline(saved)
        meta = {
            "filename": original_name,
            "storedFile": saved.name,
            "outlineCount": len(outline),
            "outline": outline,
            "message": "模板已导入，导出 DOCX 时将以该模板作为格式底稿。",
        }
        TEMPLATE_META_FILE.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
        self.send_json(meta)

    def read_json(self) -> dict:
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0:
            return {}
        return json.loads(self.rfile.read(length).decode("utf-8"))

    def send_json(self, data: dict) -> None:
        payload = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


def main() -> None:
    port = int(os.environ.get("BID_TOOL_PORT", "8767"))
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print(f"投标文件解析工具：http://127.0.0.1:{port}/index.html")
    server.serve_forever()


if __name__ == "__main__":
    main()
