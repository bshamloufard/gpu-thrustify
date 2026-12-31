INK = "#172c3e"
MUTED = "#536476"


def document(
    width: int, height: int, title: str, elements: list[str], scalable: bool = False
) -> str:
    view_box = f' viewBox="0 0 {width} {height}"' if scalable else ""
    start = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}"',
        f'{view_box} font-family="system-ui, sans-serif">',
        f"<title>{title}</title>",
        f'<rect width="{width}" height="{height}" fill="#fff"/>',
    ]
    return "".join([*start, *elements, "</svg>"])


def text(
    x: float,
    y: float,
    content: str,
    size: int,
    color: str = INK,
    weight: int = 400,
    anchor: str = "start",
) -> str:
    return (
        f'<text x="{x}" y="{y}" fill="{color}" font-size="{size}"'
        f' font-weight="{weight}" text-anchor="{anchor}">{content}</text>'
    )


def line(
    x1: float,
    y1: float,
    x2: float,
    y2: float,
    color: str = "#dce2e7",
    width: float = 1,
    attributes: str = "",
) -> str:
    return (
        f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}"'
        f' stroke="{color}" stroke-width="{width}" {attributes}/>'
    )
