import json
import sys
import tempfile
import unittest
from pathlib import Path

import torch

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from app.rvc_manager import RvcManager


def _make_model(
    models_dir: Path,
    model_id: str,
    name: str,
    val: float,
    *,
    sr: str = "48k",
    sr_int: int = 48000,
    base_model: str = "klm43_x3",
    f0_med: float = 200.0,
    shape: tuple[int, ...] = (4, 4),
    buf_val: int = 1,
) -> None:
    d = models_dir / model_id
    d.mkdir(parents=True, exist_ok=True)
    ckpt = {
        "weight": {
            "enc.w": torch.full(shape, val, dtype=torch.float16),
            "dec.step": torch.tensor([buf_val], dtype=torch.int64),
        },
        "config": [1025, 32, 192, 192, 768, 2, 6, 3, 0, "1", [3, 7, 11], [[1, 3, 5]], [10, 6, 2, 2, 2], 512, [16, 16, 4, 4, 4], 109, 256, sr_int],
        "info": "100epoch",
        "sr": sr,
        "f0": 1,
        "version": "v2",
    }
    torch.save(ckpt, str(d / "model.pth"))
    (d / "meta.json").write_text(
        json.dumps(
            {
                "name": name,
                "sr": sr_int,
                "version": "v2",
                "base_model": base_model,
                "epochs": 100,
                "median_f0_hz": f0_med,
                "f0_p05_hz": f0_med * 0.75,
                "f0_p95_hz": f0_med * 1.25,
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )


class TestModelMerge(unittest.TestCase):
    def _make_mgr(self, tmp: Path) -> RvcManager:
        mgr = RvcManager(tmp)
        mgr.voice_models_dir.mkdir(parents=True, exist_ok=True)
        return mgr

    def test_merge_two_and_three_models_weights_and_meta(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            mgr = self._make_mgr(Path(td))
            _make_model(mgr.voice_models_dir, "vm_aaaa", "VoiceA", 1.0, f0_med=200.0, buf_val=7)
            _make_model(mgr.voice_models_dir, "vm_bbbb", "VoiceB", 3.0, f0_med=300.0, buf_val=9)
            _make_model(mgr.voice_models_dir, "vm_cccc", "VoiceC", 5.0, f0_med=250.0, buf_val=11)

            res2 = mgr.merge_models("MixAB", [{"id": "vm_aaaa", "weight": 75}, {"id": "vm_bbbb", "weight": 25}])
            self.assertEqual(res2["source"], "merged")
            self.assertEqual(res2["sr"], 48000)
            self.assertEqual(res2["base_model"], "klm43_x3")
            self.assertFalse(res2["has_index"])
            self.assertAlmostEqual(res2["median_f0_hz"], 225.0, places=2)

            ckpt2 = torch.load(str(mgr.voice_models_dir / res2["id"] / "model.pth"), map_location="cpu", weights_only=False)
            self.assertEqual(ckpt2["weight"]["enc.w"].dtype, torch.float16)
            self.assertAlmostEqual(float(ckpt2["weight"]["enc.w"][0, 0]), 1.5, places=2)
            # Non-float buffer comes from primary (highest weight: vm_aaaa)
            self.assertEqual(int(ckpt2["weight"]["dec.step"][0]), 7)

            res3 = mgr.merge_models("", [
                {"id": "vm_aaaa", "weight": 60},
                {"id": "vm_bbbb", "weight": 30},
                {"id": "vm_cccc", "weight": 10},
            ])
            ckpt3 = torch.load(str(mgr.voice_models_dir / res3["id"] / "model.pth"), map_location="cpu", weights_only=False)
            self.assertAlmostEqual(float(ckpt3["weight"]["enc.w"][0, 0]), 0.6 * 1.0 + 0.3 * 3.0 + 0.1 * 5.0, places=2)
            listed = {m["id"]: m for m in mgr.list_models()}
            self.assertIn(res3["id"], listed)
            self.assertEqual(len(listed[res3["id"]]["merged_from"]), 3)

    def test_merge_rejects_incompatible_and_invalid(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            mgr = self._make_mgr(Path(td))
            _make_model(mgr.voice_models_dir, "vm_48k1", "M48", 1.0, sr="48k", sr_int=48000)
            _make_model(mgr.voice_models_dir, "vm_40k1", "M40", 2.0, sr="40k", sr_int=40000)
            _make_model(mgr.voice_models_dir, "vm_bad1", "MBad", 2.0, sr="48k", sr_int=48000, shape=(4, 8))

            with self.assertRaises(ValueError):
                mgr.merge_models("dup", [{"id": "vm_48k1", "weight": 50}, {"id": "vm_48k1", "weight": 50}])
            with self.assertRaises(ValueError):
                mgr.merge_models("sr", [{"id": "vm_48k1", "weight": 50}, {"id": "vm_40k1", "weight": 50}])
            with self.assertRaises(ValueError):
                mgr.merge_models("shape", [{"id": "vm_48k1", "weight": 50}, {"id": "vm_bad1", "weight": 50}])
            with self.assertRaises(ValueError):
                mgr.merge_models("zero", [{"id": "vm_48k1", "weight": 0}, {"id": "vm_40k1", "weight": 100}])


if __name__ == "__main__":
    unittest.main()
