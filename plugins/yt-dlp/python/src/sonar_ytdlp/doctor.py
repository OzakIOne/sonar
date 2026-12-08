import shutil
import sys
from typing import Any

import yt_dlp


def doctor(_payload: Any) -> dict:
    ffmpeg = shutil.which("ffmpeg")
    return {
        "python": sys.version.split()[0],
        "ytDlp": yt_dlp.version.__version__,
        "ffmpegPath": ffmpeg,
        "ready": ffmpeg is not None,
    }
