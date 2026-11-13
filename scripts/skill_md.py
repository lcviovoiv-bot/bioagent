"""HTML → markdown：基于 DOM 事件的解析器，供技能详情页采集使用。

不用正则替换，是因为嵌套列表、pre 内含标签、以及 "标题 + 代码" 混排的场景会互相吃掉内容。
这里按标签栈生成 markdown，并保证文本不丢：调用方可用 text_len() 做守恒校验。
"""
import html as H
import re
from html.parser import HTMLParser

BLOCK = {"p", "div", "section", "article", "header", "footer", "tr", "table", "figure"}
HEAD = {"h1": 1, "h2": 2, "h3": 3, "h4": 4, "h5": 5, "h6": 6}


class _MD(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out = []
        self.pre = False
        self.list_stack = []  # ['ul'] 或 ['ol', counter]
        self.href = None
        self.skip = 0
        self.in_code = False

    def _nl(self):
        if self.out and not self.out[-1].endswith("\n"):
            self.out.append("\n")

    def _blank(self):
        self.out.append("\n\n")

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag in ("script", "style", "button", "svg"):
            self.skip += 1
            return
        if self.skip:
            return
        if tag in HEAD:
            self._blank()
            self.out.append("#" * HEAD[tag] + " ")
        elif tag == "pre":
            self._blank()
            self.out.append("```\n")
            self.pre = True
        elif tag == "code" and not self.pre:
            self.out.append("`")
            self.in_code = True
        elif tag == "strong" or tag == "b":
            self.out.append("**")
        elif tag == "em" or tag == "i":
            self.out.append("*")
        elif tag == "a":
            self.href = a.get("href") or ""
            self.out.append("[")
        elif tag in ("ul", "ol"):
            self._nl()
            self.list_stack.append(["ol", 0] if tag == "ol" else ["ul", 0])
        elif tag == "li":
            self._nl()
            depth = max(0, len(self.list_stack) - 1)
            marker = "- "
            if self.list_stack and self.list_stack[-1][0] == "ol":
                self.list_stack[-1][1] += 1
                marker = f"{self.list_stack[-1][1]}. "
            self.out.append("  " * depth + marker)
        elif tag == "blockquote":
            self._nl()
            self.out.append("> ")
        elif tag == "hr":
            self._blank()
            self.out.append("---")
            self._blank()
        elif tag == "br":
            self.out.append("\n" if self.pre else "  \n")
        elif tag in BLOCK:
            self._nl()

    def handle_endtag(self, tag):
        if tag in ("script", "style", "button", "svg"):
            self.skip = max(0, self.skip - 1)
            return
        if self.skip:
            return
        if tag in HEAD:
            self._blank()
        elif tag == "pre":
            if not self.out[-1].endswith("\n"):
                self.out.append("\n")
            self.out.append("```")
            self._blank()
            self.pre = False
        elif tag == "code" and self.in_code:
            self.out.append("`")
            self.in_code = False
        elif tag in ("strong", "b"):
            self.out.append("**")
        elif tag in ("em", "i"):
            self.out.append("*")
        elif tag == "a":
            if self.href is not None:
                self.out.append(f"]({self.href})" if self.href else "]")
                self.href = None
        elif tag in ("ul", "ol"):
            if self.list_stack:
                self.list_stack.pop()
            self._nl()
        elif tag in ("li", "p", "blockquote", "tr", "table"):
            self._nl()
        elif tag in BLOCK:
            self._nl()

    def handle_data(self, data):
        if self.skip:
            return
        if self.pre:
            self.out.append(data)
        else:
            self.out.append(re.sub(r"[ \t\r\n]+", " ", data))


def to_markdown(fragment: str) -> str:
    p = _MD()
    p.feed(fragment)
    p.close()
    text = "".join(p.out)
    text = re.sub(r"[ \t]+\n", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    text = re.sub(r"^\s+", "", text)
    return text.strip()


class _Text(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.buf = []
        self.skip = 0
        self.pre = 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style", "button", "svg"):
            self.skip += 1
        if tag == "pre":
            self.pre += 1

    def handle_endtag(self, tag):
        if tag in ("script", "style", "button", "svg"):
            self.skip = max(0, self.skip - 1)
        if tag == "pre":
            self.pre = max(0, self.pre - 1)

    def handle_data(self, data):
        if not self.skip and not self.pre:
            self.buf.append(data)


def text_len(fragment: str) -> int:
    """HTML 原始正文的有效字符数（去掉脚本/样式与空白），用于校验转换守恒。"""
    p = _Text()
    p.feed(fragment)
    p.close()
    return len(re.sub(r"[\s]", "", "".join(p.buf)))


def md_text_len(md: str) -> int:
    """markdown 去掉标记后的有效字符数。"""
    text = re.sub(r"```.*?```", "", md, flags=re.S)
    return len(re.sub(r"[#*`\[\]()\s]", "", text))
