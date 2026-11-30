"""One photograph in the pinned image runtime; exits before the next PUP call."""
import argparse
from pathlib import Path
from observe import Observer, read


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--task', type=Path, required=True)
    args = parser.parse_args()
    task = read(args.task)
    observer = Observer(task['config'], args.task.parent)
    observer.verify_sources()
    observer.photograph(task['frame'], task['manifest'], args.task.parent/'native', task['recipe'])


if __name__ == '__main__':
    main()
