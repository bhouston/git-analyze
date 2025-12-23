#!/usr/bin/env node

import NodeGit from 'nodegit';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import pLimit from 'p-limit';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Binary asset file extensions
const ASSET_EXTENSIONS = new Set([
  // Images
  '.jpg', '.jpeg', '.png', '.gif', '.bmp', '.tiff', '.tif', '.webp', '.svg', '.ico',
  // 3D Models
  '.gltf', '.glb', '.obj', '.fbx', '.dae', '.3ds', '.3dm', '.3mf', '.amf', '.ply', '.stl', '.blend',
  '.drc', '.bvh', '.md2', '.mdd', '.lwo', '.wrl', '.vtk', '.vtp', '.usdz', '.ifc', '.gcode',
  '.kmz', '.tilt', '.vox', '.pcd', '.pdb', '.xyz', '.nrrd', '.mpd', '.mtl', '.ies',
  // Binary data
  '.bin', '.wasm',
  // Audio
  '.mp3', '.wav', '.ogg', '.m4a',
  // Video
  '.mp4', '.webm',
  // Fonts
  '.woff', '.woff2', '.ttf', '.otf', '.eot',
  // Archives
  '.zip', '.gz', '.tar',
  // Other binary formats
  '.exr', '.hdr', '.ktx', '.ktx2', '.dds'
]);

interface AssetInfo {
  name: string;
  path: string;
  type: string; // MIME type
  extension: string; // File extension
  size: number;
  historical: boolean;
  objectId: string;
}

interface FileTypeStats {
  type: string; // MIME type
  extension: string; // File extension
  totalSize: number;
  currentSize: number;
  historicalSize: number;
  totalCount: number;
  currentCount: number;
  historicalCount: number;
}

interface AnalysisResult {
  totalRepoSize: number;
  totalAssetSize: number;
  currentAssetSize: number;
  historicalAssetSize: number;
  nonAssetSize: number;
  objectCount: number;
  assetObjectCount: number;
  currentAssetObjectCount: number;
  historicalAssetObjectCount: number;
  assets: AssetInfo[];
  fileTypeStats: FileTypeStats[];
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(2)} ${sizes[i]}`;
}

function isAssetFile(filename: string): boolean {
  const ext = path.extname(filename).toLowerCase();
  return ASSET_EXTENSIONS.has(ext);
}

// Get file extension (normalized to lowercase, with dot)
function getFileExtension(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  return ext || '(no extension)';
}

// MIME type mapping based on file extension
function getMimeType(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  const mimeTypes: Record<string, string> = {
    // Images
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.bmp': 'image/bmp',
    '.tiff': 'image/tiff',
    '.tif': 'image/tiff',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    // 3D Models
    '.gltf': 'model/gltf+json',
    '.glb': 'model/gltf-binary',
    '.obj': 'model/obj',
    '.fbx': 'application/octet-stream',
    '.dae': 'model/vnd.collada+xml',
    '.3ds': 'application/octet-stream',
    '.3dm': 'model/3dm',
    '.3mf': 'model/3mf',
    '.amf': 'application/amf+xml',
    '.ply': 'application/ply',
    '.stl': 'model/stl',
    '.blend': 'application/x-blender',
    '.drc': 'application/draco',
    '.bvh': 'application/bvh',
    '.md2': 'model/md2',
    '.mdd': 'application/mdd',
    '.lwo': 'model/lwo',
    '.wrl': 'model/vrml',
    '.vtk': 'model/vtk',
    '.vtp': 'model/vtp',
    '.usdz': 'model/usd',
    '.ifc': 'application/ifc',
    '.gcode': 'text/x-gcode',
    '.kmz': 'application/vnd.google-earth.kmz',
    '.tilt': 'application/tilt',
    '.vox': 'application/vox',
    '.pcd': 'application/pcd',
    '.pdb': 'chemical/x-pdb',
    '.xyz': 'chemical/x-xyz',
    '.nrrd': 'image/nrrd',
    '.mpd': 'application/mpd',
    '.mtl': 'model/mtl',
    // IES photometric data
    '.ies': 'application/ies',
    // Binary data
    '.bin': 'application/octet-stream',
    '.wasm': 'application/wasm',
    // Audio
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.m4a': 'audio/mp4',
    // Video
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    // Fonts
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.otf': 'font/otf',
    '.eot': 'application/vnd.ms-fontobject',
    // Archives
    '.zip': 'application/zip',
    '.gz': 'application/gzip',
    '.tar': 'application/x-tar',
    // Other
    '.exr': 'image/x-exr',
    '.hdr': 'image/vnd.radiance',
    '.ktx': 'image/ktx',
    '.ktx2': 'image/ktx2',
    '.dds': 'image/vnd-ms.dds'
  };
  return mimeTypes[ext] || 'application/octet-stream';
}

async function getBranchTree(repo: NodeGit.Repository, branchName?: string): Promise<{ tree: NodeGit.Tree; branch: NodeGit.Reference }> {
  let branch: NodeGit.Reference;
  
  if (branchName) {
    // Use specified branch
    try {
      branch = await repo.getBranch(branchName);
    } catch (e) {
      throw new Error(`Could not find branch '${branchName}'`);
    }
  } else {
    // Try to find main branch, fallback to master, then try HEAD
    try {
      branch = await repo.getBranch('main');
    } catch (e) {
      try {
        branch = await repo.getBranch('master');
      } catch (e2) {
        // Try to get HEAD reference
        try {
          branch = await repo.head();
        } catch (e3) {
          throw new Error('Could not find main, master, or HEAD branch. Please specify a branch with --branch');
        }
      }
    }
  }
  
  const commit = await repo.getCommit(branch.target());
  const tree = await commit.getTree();
  return { tree, branch };
}

async function getAllFilesInTree(tree: NodeGit.Tree, prefix: string = ''): Promise<Set<string>> {
  const files = new Set<string>();
  const entryCount = tree.entryCount();
  
  for (let i = 0; i < entryCount; i++) {
    const entry = tree.entryByIndex(i);
    const name = entry.name();
    const fullPath = prefix ? `${prefix}/${name}` : name;
    
    if (entry.isFile()) {
      files.add(fullPath);
    } else if (entry.isTree()) {
      const subTree = await entry.getTree();
      const subFiles = await getAllFilesInTree(subTree, fullPath);
      subFiles.forEach(f => files.add(f));
    }
  }
  
  return files;
}

async function collectAllObjectPaths(repo: NodeGit.Repository, branchName?: string, maxCommits?: number, parallel?: number): Promise<Map<string, { path: string; isInBranch: boolean }>> {
  // Map: objectId -> { path, isInBranch }
  // Note: We only need to check if objects are in the specified branch to determine historical vs current.
  // We walk commits to get file paths for classification (to identify assets by extension).
  // For objects not in the specified branch, we could skip commit walking and use size heuristics,
  // but having file paths gives more accurate classification.
  const objectPathMap = new Map<string, { path: string; isInBranch: boolean }>();
  
  // Get branch commit and collect its objects first
  const { tree: branchTree, branch } = await getBranchTree(repo, branchName);
  const branchObjects = new Set<string>();
  const branchDisplayName = branch.shorthand() || branchName || 'main/master';
  
  // Collect all objects from the specified branch
  async function collectFromTree(tree: NodeGit.Tree, prefix: string = '', isInBranch: boolean = false) {
    const entryCount = tree.entryCount();
    for (let i = 0; i < entryCount; i++) {
      const entry = tree.entryByIndex(i);
      const name = entry.name();
      const fullPath = prefix ? `${prefix}/${name}` : name;
      
      if (entry.isFile()) {
        const oid = entry.id().toString();
        if (isInBranch) {
          objectPathMap.set(oid, { path: fullPath, isInBranch: true });
          branchObjects.add(oid);
        } else {
          // Only add if we haven't seen it in the branch
          if (!objectPathMap.has(oid)) {
            objectPathMap.set(oid, { path: fullPath, isInBranch: false });
          }
        }
      } else if (entry.isTree()) {
        const subTree = await entry.getTree();
        await collectFromTree(subTree, fullPath, isInBranch);
      }
    }
  }
  
  await collectFromTree(branchTree, '', true);
  console.log(`Collected ${branchObjects.size} objects from branch '${branchDisplayName}'`);
  
  // Walk all commits to find historical object paths
  const walker = repo.createRevWalk();
  walker.sorting(NodeGit.Revwalk.SORT.TIME);
  walker.pushHead();
  
  // Collect all commit OIDs first
  const commitOids: NodeGit.Oid[] = [];
  let oid: NodeGit.Oid | null = await walker.next().catch(() => null);
  while (oid) {
    commitOids.push(oid);
    if (maxCommits !== undefined && commitOids.length >= maxCommits) {
      break;
    }
    oid = await walker.next().catch(() => null);
  }
  
  if (maxCommits !== undefined) {
    console.log(`Processing ${commitOids.length} commits to find historical object paths...`);
  } else {
    console.log(`Processing ${commitOids.length} commits to find historical object paths...`);
  }
  
  // Process commits in parallel with concurrency limit
  const commitLimit = pLimit(parallel || 10);
  let commitCount = 0;
  const commitPromises = commitOids.map(commitOid =>
    commitLimit(async () => {
      try {
        const commit = await repo.getCommit(commitOid);
        const tree = await commit.getTree();
        await collectFromTree(tree, '', false);
        
        commitCount++;
        if (commitCount % 100 === 0) {
          process.stdout.write(`\rProcessed ${commitCount}/${commitOids.length} commits, found ${objectPathMap.size} total objects...`);
        }
      } catch (e) {
        // Skip if commit can't be loaded
        commitCount++;
      }
    })
  );
  
  await Promise.all(commitPromises);
  
  const historicalCount = Array.from(objectPathMap.values()).filter(v => !v.isInBranch).length;
  console.log(`\nWalked ${commitCount} commits, found paths for ${objectPathMap.size} total objects (${historicalCount} historical)\n`);
  
  return objectPathMap;
}

/**
 * Get compressed sizes for all objects in pack files
 * Returns a map of objectId -> compressedSize (in bytes)
 */
function getCompressedSizesFromPacks(repoPath: string): Map<string, number> {
  const compressedSizes = new Map<string, number>();
  
  // Determine the .git directory path
  let gitObjectsPath: string;
  const gitDir = path.join(repoPath, '.git');
  if (fs.existsSync(gitDir)) {
    gitObjectsPath = path.join(gitDir, 'objects', 'pack');
  } else if (path.basename(repoPath) === '.git' && fs.existsSync(path.join(repoPath, 'config'))) {
    // Bare repo
    gitObjectsPath = path.join(repoPath, 'objects', 'pack');
  } else {
    return compressedSizes; // No pack files found
  }
  
  if (!fs.existsSync(gitObjectsPath)) {
    return compressedSizes;
  }
  
  // Find all .idx files
  const idxFiles = fs.readdirSync(gitObjectsPath)
    .filter(file => file.endsWith('.idx'))
    .map(file => path.join(gitObjectsPath, file));
  
  if (idxFiles.length === 0) {
    return compressedSizes;
  }
  
  // Process each pack file separately for better reliability
  for (const idxFile of idxFiles) {
    try {
      // Run git verify-pack for this idx file
      const verifyPackOutput = execSync(
        `git verify-pack -v "${idxFile}"`,
        { 
          cwd: repoPath,
          encoding: 'utf-8',
          maxBuffer: 1024 * 1024 * 100 // 100MB buffer
        }
      );
      
      // Parse output: format is "sha1 type uncompressedSize compressedSize offset [delta-info]"
      const lines = verifyPackOutput.split('\n');
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('pack') || trimmed.startsWith('non delta')) {
          continue;
        }
        
        // Split by whitespace
        const parts = trimmed.split(/\s+/);
        if (parts.length >= 4) {
          const sha = parts[0];
          const compressedSize = parseInt(parts[3], 10);
          
          // Verify it's a valid SHA-1 (40 hex chars)
          if (sha.length === 40 && /^[0-9a-f]{40}$/i.test(sha) && !isNaN(compressedSize)) {
            compressedSizes.set(sha, compressedSize);
          }
        }
      }
    } catch (error) {
      // Continue with other pack files if one fails
      console.warn(`Warning: Could not read pack file ${path.basename(idxFile)}:`, (error as Error).message);
    }
  }
  
  return compressedSizes;
}

/**
 * Get compressed sizes for loose objects
 * Loose objects are stored as zlib-compressed files, so file size = compressed size
 * Returns a map of objectId -> compressedSize (in bytes)
 */
function getCompressedSizesForLooseObjects(repoPath: string, objectIds: string[]): Map<string, number> {
  const compressedSizes = new Map<string, number>();
  
  // Determine the .git/objects directory path
  let gitObjectsPath: string;
  const gitDir = path.join(repoPath, '.git');
  if (fs.existsSync(gitDir)) {
    gitObjectsPath = path.join(gitDir, 'objects');
  } else if (path.basename(repoPath) === '.git' && fs.existsSync(path.join(repoPath, 'config'))) {
    // Bare repo
    gitObjectsPath = path.join(repoPath, 'objects');
  } else {
    return compressedSizes;
  }
  
  if (!fs.existsSync(gitObjectsPath)) {
    return compressedSizes;
  }
  
  // Check each object ID
  for (const objectId of objectIds) {
    // Loose objects are stored as .git/objects/XX/YY... where XX is first 2 chars, YY... is rest
    const prefix = objectId.substring(0, 2);
    const suffix = objectId.substring(2);
    const objectPath = path.join(gitObjectsPath, prefix, suffix);
    
    try {
      if (fs.existsSync(objectPath)) {
        const stats = fs.statSync(objectPath);
        compressedSizes.set(objectId, stats.size);
      }
    } catch (error) {
      // Skip if file doesn't exist or can't be read
    }
  }
  
  return compressedSizes;
}

async function analyzeRepository(repoPath: string, branchName?: string, maxCommits?: number, parallel?: number): Promise<AnalysisResult> {
  // Check if repoPath is a bare repo (.git directory) or normal repo
  let gitRepoPath = repoPath;
  const gitDir = path.join(repoPath, '.git');
  if (fs.existsSync(gitDir)) {
    gitRepoPath = repoPath; // Normal repo, nodegit can handle it
  } else if (path.basename(repoPath) === '.git' && fs.existsSync(path.join(repoPath, 'config'))) {
    gitRepoPath = repoPath; // Bare repo
  }
  
  const repo = await NodeGit.Repository.open(gitRepoPath);
  const odb = await repo.odb();
  
  console.log('Analyzing git repository...');
  if (maxCommits !== undefined) {
    console.log(`Processing limited to ${maxCommits} commits for faster analysis...`);
  } else {
    console.log('This may take a while for large repositories...');
  }
  console.log();
  
  // Build map of all object IDs to their paths (from all commits)
  const objectPathMap = await collectAllObjectPaths(repo, branchName, maxCommits, parallel);
  
  // Build set of branch object IDs from the path map
  const branchObjects = new Set<string>();
  for (const [oid, info] of objectPathMap.entries()) {
    if (info.isInBranch) {
      branchObjects.add(oid);
    }
  }
  
  // Walk all objects in the ODB
  const result: AnalysisResult = {
    totalRepoSize: 0,
    totalAssetSize: 0,
    currentAssetSize: 0,
    historicalAssetSize: 0,
    nonAssetSize: 0,
    objectCount: 0,
    assetObjectCount: 0,
    currentAssetObjectCount: 0,
    historicalAssetObjectCount: 0,
    assets: [],
    fileTypeStats: []
  };
  
  console.log('Getting all object IDs from repository...');
  
  // Use git CLI to get all object IDs (more reliable than ODB iteration)
  const allObjectIds: string[] = [];
  try {
    const gitOutput = execSync('git rev-list --all --objects', { 
      cwd: repoPath,
      encoding: 'utf-8',
      maxBuffer: 1024 * 1024 * 100 // 100MB buffer for large repos
    });
    const lines = gitOutput.split('\n');
    for (const line of lines) {
      const parts = line.trim().split(/\s+/);
      if (parts.length >= 2 && parts[0].length === 40) {
        // Valid SHA-1 hash
        allObjectIds.push(parts[0]);
      }
    }
  } catch (error) {
    console.error('Error getting object IDs from git:', error);
    throw error;
  }
  
  console.log(`Found ${allObjectIds.length} objects to analyze\n`);
  
  // Get compressed sizes for all objects
  console.log('Getting compressed sizes from pack files...');
  const packedCompressedSizes = getCompressedSizesFromPacks(repoPath);
  console.log(`Found ${packedCompressedSizes.size} objects in pack files`);
  
  console.log('Getting compressed sizes for loose objects...');
  const uniqueObjectIds = Array.from(new Set(allObjectIds));
  const looseCompressedSizes = getCompressedSizesForLooseObjects(repoPath, uniqueObjectIds);
  console.log(`Found ${looseCompressedSizes.size} loose objects\n`);
  
  // Combine both maps (loose objects take precedence if there's a conflict, though there shouldn't be)
  const compressedSizes = new Map<string, number>();
  for (const [oid, size] of packedCompressedSizes) {
    compressedSizes.set(oid, size);
  }
  for (const [oid, size] of looseCompressedSizes) {
    compressedSizes.set(oid, size);
  }
  
  console.log('Analyzing all objects in repository...');
  
  // Map to track all file types by extension
  const allFileTypeStats = new Map<string, FileTypeStats>();
  
  // Process all objects in parallel with concurrency limit
  const objectLimit = pLimit(parallel || 20); // Use parallel limit for I/O-bound operations
  
  let processedCount = 0;
  const objectPromises = uniqueObjectIds.map(oidStr =>
    objectLimit(async () => {
      try {
        const oid = NodeGit.Oid.fromString(oidStr);
        const obj = await odb.read(oid);
        // Use compressed size if available, fallback to uncompressed size
        const uncompressedSize = obj.size();
        const size = compressedSizes.get(oidStr) ?? uncompressedSize;
        const type = obj.type();
        
        if (type === NodeGit.Object.TYPE.BLOB) {
          result.totalRepoSize += size;
          result.objectCount++;
          
          const pathInfo = objectPathMap.get(oidStr);
          const isInBranch = branchObjects.has(oidStr);
          const isHistorical = !isInBranch;
          
          // Get file extension and MIME type
          let fileExtension = '(no extension)';
          let mimeType = 'application/octet-stream';
          
          if (pathInfo) {
            fileExtension = getFileExtension(pathInfo.path);
            mimeType = getMimeType(pathInfo.path);
          }
          
          // Track all file types (not just assets)
          const extensionKey = fileExtension;
          if (!allFileTypeStats.has(extensionKey)) {
            allFileTypeStats.set(extensionKey, {
              type: mimeType,
              extension: fileExtension,
              totalSize: 0,
              currentSize: 0,
              historicalSize: 0,
              totalCount: 0,
              currentCount: 0,
              historicalCount: 0
            });
          }
          
          const fileStats = allFileTypeStats.get(extensionKey)!;
          fileStats.totalSize += size;
          fileStats.totalCount++;
          
          if (isHistorical) {
            fileStats.historicalSize += size;
            fileStats.historicalCount++;
          } else {
            fileStats.currentSize += size;
            fileStats.currentCount++;
          }
          
          // Also track assets separately for backward compatibility
          let isAsset = false;
          if (pathInfo) {
            isAsset = isAssetFile(pathInfo.path);
          }
          
          if (isAsset) {
            result.totalAssetSize += size;
            result.assetObjectCount++;
            
            if (isInBranch) {
              result.currentAssetSize += size;
              result.currentAssetObjectCount++;
            } else {
              result.historicalAssetSize += size;
              result.historicalAssetObjectCount++;
            }
            
            // Collect asset information for JSON output
            const fileName = pathInfo ? path.basename(pathInfo.path) : `unknown_${oidStr.substring(0, 8)}`;
            const fullPath = pathInfo ? pathInfo.path : `unknown/${fileName}`;
            
            result.assets.push({
              name: fileName,
              path: fullPath,
              type: mimeType,
              extension: fileExtension,
              size: size,
              historical: isHistorical,
              objectId: oidStr
            });
          } else {
            result.nonAssetSize += size;
          }
        }
        
        processedCount++;
        if (processedCount % 1000 === 0) {
          process.stdout.write(`\rProcessed ${processedCount}/${uniqueObjectIds.length} objects...`);
        }
      } catch (error) {
        // Skip objects that can't be read
        processedCount++;
      }
    })
  );
  
  await Promise.all(objectPromises);
  
  console.log(`\nProcessed ${processedCount} blob objects total\n`);
  
  // Convert to array and sort by total size descending
  result.fileTypeStats = Array.from(allFileTypeStats.values()).sort((a, b) => b.totalSize - a.totalSize);
  
  return result;
}

function findGitRepository(repoPath: string): string {
  const resolvedPath = path.resolve(repoPath);
  
  // Check if the path itself is a .git directory (bare repo)
  if (fs.existsSync(resolvedPath) && fs.statSync(resolvedPath).isDirectory() && path.basename(resolvedPath) === '.git') {
    const gitDir = resolvedPath;
    if (fs.existsSync(path.join(gitDir, 'config'))) {
      return resolvedPath;
    }
  }
  
  // Check if .git directory exists in the path (normal repo)
  const gitDir = path.join(resolvedPath, '.git');
  if (fs.existsSync(gitDir)) {
    return resolvedPath;
  }
  
  // Check if the path is inside a git repository (walk up)
  let currentPath = resolvedPath;
  while (currentPath !== path.dirname(currentPath)) {
    const testGitDir = path.join(currentPath, '.git');
    if (fs.existsSync(testGitDir)) {
      return currentPath;
    }
    currentPath = path.dirname(currentPath);
  }
  
  throw new Error(`No git repository found at or above: ${repoPath}`);
}

async function main() {
  const argv = await yargs(hideBin(process.argv))
    .option('repo', {
      alias: 'r',
      type: 'string',
      description: 'Path to the git repository to analyze',
      default: process.cwd()
    })
    .option('max-commits', {
      alias: 'c',
      type: 'number',
      description: 'Limit the number of commits to process (for faster testing)'
    })
    .option('output', {
      alias: 'o',
      type: 'string',
      description: 'Output directory for JSON file (defaults to <repo>/git-analyze)'
    })
    .option('branch', {
      alias: 'b',
      type: 'string',
      description: 'Branch to analyze (defaults to main/master/HEAD)'
    })
    .option('parallel', {
      alias: 'p',
      type: 'number',
      description: 'Number of parallel operations for commits and objects',
      default: Math.max(1, os.cpus().length - 2)
    })
    .help()
    .alias('help', 'h')
    .version()
    .alias('version', 'v')
    .epilogue('Analyze git repository storage for binary assets.\n\nExamples:\n  git-asset-analyze --repo /path/to/repo\n  git-asset-analyze --branch main --max-commits 100\n  npx git-asset-analyze --repo . --branch develop')
    .parse();
  
  const repoPathInput = argv.repo as string;
  const maxCommits = argv['max-commits'] as number | undefined;
  const outputDir = argv.output as string | undefined;
  const branchName = argv.branch as string | undefined;
  const parallel = argv.parallel as number;
  
  let repoPath: string;
  try {
    repoPath = findGitRepository(repoPathInput);
  } catch (error) {
    console.error(`Error: ${(error as Error).message}`);
    process.exit(1);
  }
  
  const branchDisplayName = branchName || 'main/master/HEAD (auto-detected)';
  console.log(`Analyzing repository at: ${repoPath}`);
  console.log(`Branch: ${branchDisplayName}\n`);
  
  try {
    const result = await analyzeRepository(repoPath, branchName, maxCommits, parallel);
    
    // Print results
    console.log('='.repeat(60));
    console.log('GIT REPOSITORY STORAGE ANALYSIS');
    console.log('='.repeat(60));
    console.log();
    console.log('Note: All sizes shown are compressed disk space (as stored in .git directory)');
    console.log();
    console.log('Total Repository Size (disk space):');
    console.log(`  ${formatBytes(result.totalRepoSize)} (${result.totalRepoSize.toLocaleString()} bytes)`);
    console.log(`  Objects analyzed: ${result.objectCount.toLocaleString()}`);
    console.log();
    console.log('Asset Breakdown (disk space):');
    console.log(`  Total Assets: ${formatBytes(result.totalAssetSize)} (${result.totalAssetSize.toLocaleString()} bytes)`);
    const currentLabel = branchName ? `in branch '${branchName}'` : 'in main/master branch';
    console.log(`    Current (${currentLabel}): ${formatBytes(result.currentAssetSize)} (${result.currentAssetObjectCount.toLocaleString()} objects)`);
    console.log(`    Historical (not in branch): ${formatBytes(result.historicalAssetSize)} (${result.historicalAssetObjectCount.toLocaleString()} objects)`);
    console.log();
    console.log('Non-Asset Content (disk space):');
    console.log(`  ${formatBytes(result.nonAssetSize)} (${result.nonAssetSize.toLocaleString()} bytes)`);
    console.log();
    console.log('Potential Savings (disk space):');
    const savingsIfAssetsRemoved = result.totalAssetSize;
    const savingsIfHistoricalAssetsRemoved = result.historicalAssetSize;
    console.log(`  If all assets removed: ${formatBytes(savingsIfAssetsRemoved)} (${((savingsIfAssetsRemoved / result.totalRepoSize) * 100).toFixed(2)}%)`);
    console.log(`  If only historical assets removed: ${formatBytes(savingsIfHistoricalAssetsRemoved)} (${((savingsIfHistoricalAssetsRemoved / result.totalRepoSize) * 100).toFixed(2)}%)`);
    console.log();
    
    // File type breakdown
    console.log('File Type Breakdown (disk space):');
    console.log('─'.repeat(100));
    console.log(`${'Extension'.padEnd(15)} ${'MIME Type'.padEnd(30)} ${'Total Size'.padEnd(15)} ${'Current'.padEnd(15)} ${'Historical'.padEnd(15)} ${'Count'.padEnd(10)}`);
    console.log('─'.repeat(100));
    
    for (const stats of result.fileTypeStats) {
      const extDisplay = stats.extension.length > 13 ? stats.extension.substring(0, 10) + '...' : stats.extension;
      const typeDisplay = stats.type.length > 28 ? stats.type.substring(0, 25) + '...' : stats.type;
      const totalDisplay = formatBytes(stats.totalSize);
      const currentDisplay = formatBytes(stats.currentSize);
      const historicalDisplay = formatBytes(stats.historicalSize);
      const countDisplay = stats.totalCount.toLocaleString();
      
      console.log(
        `${extDisplay.padEnd(15)} ${typeDisplay.padEnd(30)} ${totalDisplay.padEnd(15)} ${currentDisplay.padEnd(15)} ${historicalDisplay.padEnd(15)} ${countDisplay.padEnd(10)}`
      );
    }
    
    console.log('─'.repeat(100));
    console.log();
    console.log('='.repeat(60));
    
    // Output JSON file with all assets
    const jsonOutput = {
      summary: {
        totalRepoSize: result.totalRepoSize,
        totalAssetSize: result.totalAssetSize,
        currentAssetSize: result.currentAssetSize,
        historicalAssetSize: result.historicalAssetSize,
        nonAssetSize: result.nonAssetSize,
        objectCount: result.objectCount,
        assetObjectCount: result.assetObjectCount,
        currentAssetObjectCount: result.currentAssetObjectCount,
        historicalAssetObjectCount: result.historicalAssetObjectCount
      },
      fileTypeStats: result.fileTypeStats,
      assets: result.assets.sort((a, b) => {
        // Sort by historical first, then by size descending
        if (a.historical !== b.historical) {
          return a.historical ? -1 : 1;
        }
        return b.size - a.size;
      })
    };
    
    // Determine output directory
    const finalOutputDir = outputDir || path.join(repoPath, 'git-analyze');
    if (!fs.existsSync(finalOutputDir)) {
      fs.mkdirSync(finalOutputDir, { recursive: true });
    }
    
    const jsonPath = path.join(finalOutputDir, 'assets.json');
    fs.writeFileSync(jsonPath, JSON.stringify(jsonOutput, null, 2));
    console.log(`\nAsset details written to: ${jsonPath}`);
    console.log(`Total assets in JSON: ${result.assets.length}`);
    
  } catch (error) {
    console.error('Error analyzing repository:', error);
    process.exit(1);
  }
}

main();

