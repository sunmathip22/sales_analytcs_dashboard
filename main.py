"""Entry point to run the Sales Performance & Revenue Analytics pipeline."""

from pathlib import Path
from src.pipeline import run_pipeline


if __name__ == "__main__":
    PROJECT_ROOT = Path(__file__).resolve().parent
    run_pipeline(PROJECT_ROOT)
