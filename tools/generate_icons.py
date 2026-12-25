"""PWA 아이콘(PNG)을 생성한다.

앱의 도넛 차트를 그대로 축약한 모양이며, 색도 styles.css 의 --series-* 와 맞춘다.
외부 의존성 없이 표준 라이브러리만 쓴다.

사용법:
    python tools/generate_icons.py
"""

from __future__ import annotations

import math
import struct
import zlib
from pathlib import Path

OUTPUT_DIR = Path(__file__).resolve().parents[1] / "public" / "icons"

BACKGROUND = (0x0F, 0x2E, 0x2A)
HOLE = BACKGROUND

# styles.css 의 --series-1, 3, 4
SEGMENTS: list[tuple[float, tuple[int, int, int]]] = [
    (0.60, (0x1B, 0xAF, 0x7A)),
    (0.25, (0x2A, 0x78, 0xD6)),
    (0.15, (0xED, 0xA1, 0x00)),
]

GAP_DEGREES = 3.0
SUPERSAMPLE = 3


def _segment_color(angle: float) -> tuple[int, int, int] | None:
    """12시 방향에서 시계방향으로 진행한 각도(도)에 해당하는 조각 색."""
    cursor = 0.0
    for share, color in SEGMENTS:
        start, end = cursor, cursor + share * 360.0
        if start <= angle < end:
            # 조각 사이를 배경색으로 벌려 경계를 만든다.
            if angle < start + GAP_DEGREES / 2 or angle > end - GAP_DEGREES / 2:
                return None
            return color
        cursor = end
    return None


def _sample(x: float, y: float, center: float, outer: float, inner: float) -> tuple[int, int, int]:
    dx, dy = x - center, y - center
    distance = math.hypot(dx, dy)
    if distance > outer or distance < inner:
        return HOLE
    angle = (math.degrees(math.atan2(dx, -dy)) + 360.0) % 360.0
    return _segment_color(angle) or HOLE


def _rounded_corner_alpha(x: float, y: float, size: int, radius: float) -> bool:
    """둥근 사각형 바깥이면 True (투명 처리 대상)."""
    cx = min(max(x, radius), size - radius)
    cy = min(max(y, radius), size - radius)
    return math.hypot(x - cx, y - cy) > radius


def render(size: int, *, maskable: bool) -> bytes:
    center = size / 2
    # maskable 은 가운데 80% 원 안에 내용이 들어가야 하므로 도넛을 더 작게 그린다.
    outer = size * (0.30 if maskable else 0.37)
    inner = outer * 0.56
    corner_radius = size * 0.22

    rows: list[bytes] = []
    step = 1.0 / SUPERSAMPLE
    offset = step / 2
    for py in range(size):
        row = bytearray()
        for px in range(size):
            r = g = b = a = 0
            for sy in range(SUPERSAMPLE):
                for sx in range(SUPERSAMPLE):
                    x = px + offset + sx * step
                    y = py + offset + sy * step
                    if not maskable and _rounded_corner_alpha(x, y, size, corner_radius):
                        continue
                    cr, cg, cb = _sample(x, y, center, outer, inner)
                    r += cr
                    g += cg
                    b += cb
                    a += 255
            total = SUPERSAMPLE * SUPERSAMPLE
            if a == 0:
                row += bytes((0, 0, 0, 0))
            else:
                covered = a // 255
                row += bytes((r // covered, g // covered, b // covered, a // total))
        rows.append(bytes(row))
    return _png(size, size, rows)


def _png(width: int, height: int, rows: list[bytes]) -> bytes:
    raw = b"".join(b"\x00" + row for row in rows)

    def chunk(tag: bytes, data: bytes) -> bytes:
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    header = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(raw, 9))
        + chunk(b"IEND", b"")
    )


def main() -> None:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    targets = [
        ("icon-192.png", 192, False),
        ("icon-512.png", 512, False),
        ("icon-maskable-512.png", 512, True),
        # iOS 는 자체 마스크를 씌우므로 모서리를 깎지 않은 정사각형을 준다.
        ("apple-touch-icon.png", 180, True),
    ]
    for filename, size, maskable in targets:
        path = OUTPUT_DIR / filename
        path.write_bytes(render(size, maskable=maskable))
        print(f"{path.relative_to(OUTPUT_DIR.parents[1])}  {path.stat().st_size:,} bytes")


if __name__ == "__main__":
    main()
