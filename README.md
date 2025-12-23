# Git Repository Asset Analyzer

This tool analyzes a git repository to determine how much storage space is used by binary assets (images, 3D models, fonts, etc.) versus non-asset content, and distinguishes between assets that are currently in the main branch versus historical assets that are no longer present.

## Installation

### Via npx (recommended)

```bash
npx git-asset-analyze [options]
```

### Local Installation

```bash
git clone <repository>
cd git-analyze
npm install
```

## Usage

### Basic Usage

Analyze a directory (must be a git repository):

```bash
npm git-asset-analyze --repo ../three.js
# or short form
npx git-asset-analyze -r /path/to/repo
```

### Options

- `--repo, -r <path>` - Path to the git repository to analyze (defaults to current working directory)
- `--branch, -b <name>` - Branch to analyze (defaults to main/master/HEAD auto-detected)
- `--max-commits, -c <number>` - Limit the number of commits to process (useful for faster testing on large repositories)
- `--output, -o <path>` - Output directory for JSON file (defaults to `<repo>/git-analyze`)
- `--help, -h` - Show help message
- `--version, -v` - Show version

### Examples

```bash
# Analyze specific repository
npx git-asset-analyze --repo ~/projects/my-repo

# Analyze a specific branch
npx git-asset-analyze --branch develop

# Limit commits for faster testing
npx git-asset-analyze --max-commits 100

# Custom output directory
npx git-asset-analyze --output ./results

# Combine options
npx git-asset-analyze --repo . --branch main --max-commits 500

# Use custom parallelism
npx git-asset-analyze --parallel 8
```

## Output

The tool provides:

1. **Console Summary** with a detailed breakdown:
   - **Total Repository Size**: Total compressed disk space of all objects in the git repository (as stored in `.git` directory)
   - **Asset Breakdown**: 
     - Total assets (all binary files) - compressed disk space
     - Current assets (assets present in main branch) - compressed disk space
     - Historical assets (assets not in main branch) - compressed disk space
   - **Non-Asset Content**: Code, text files, and other non-binary content - compressed disk space
   - **Potential Savings**: Estimates of disk space that could be saved by externalizing assets

2. **JSON File** (`git-analyze/assets.json`) containing:
   - Summary statistics
   - Complete list of all binary assets with:
     - `name`: Filename
     - `path`: Full repository path
     - `type`: MIME type (inferred from file extension)
     - `size`: Compressed size in bytes (as stored on disk in `.git` directory)
     - `historical`: Boolean indicating if asset is not in main branch
     - `objectId`: Git object ID

## Important Note About Sizes

**All sizes shown represent compressed disk space** (as stored in the `.git` directory), not uncompressed file sizes. Git stores all objects compressed with zlib:

- **Text files** (code, configs, etc.) compress very well (often 10:1 or better), so their disk space is much smaller than their uncompressed size
- **Binary assets** (images, videos, etc.) compress poorly or not at all, so their disk space is closer to their uncompressed size

This means the tool accurately reflects actual disk usage. For example, if the tool reports 1.2 GB total repository size, that matches what `du -sh .git` would show, not the sum of uncompressed file sizes.

## How It Works

1. Finds the git repository (supports both normal and bare repositories)
2. Walks commits in the repository to build a map of object IDs to file paths
3. Gets compressed sizes for all objects:
   - For packed objects: Uses `git verify-pack` to get compressed sizes from pack files
   - For loose objects: Checks actual file sizes on disk (loose objects are also zlib-compressed)
4. Classifies files as assets based on file extensions (images, 3D models, fonts, etc.)
5. Determines which objects are in the main branch vs historical only
6. Calculates compressed disk space and provides a breakdown with file type statistics

## Asset File Types Detected

- Images: jpg, png, gif, bmp, tiff, webp, svg, ico
- 3D Models: gltf, glb, obj, fbx, dae, 3ds, ply, stl, blend
- Binary data: bin, wasm
- Audio: mp3, wav, ogg, m4a
- Video: mp4, webm
- Fonts: woff, woff2, ttf, otf, eot
- Archives: zip, gz, tar
- Other: exr, hdr, ktx, ktx2, dds

