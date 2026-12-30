import fs from 'node:fs';

import { fromRelativePath } from '../../../analysis/repository/shared-paths.mjs';

const TEST_FILE_PATTERN = /\.(?:test|spec)\.(?:ts|tsx)$/u;

function formatLineRange(start, end) {
  return start === end ? String(start) : `${start}-${end}`;
}

function compactLineRanges(lineNumbers) {
  const sortedLines = [...new Set(lineNumbers)].sort((left, right) => left - right);
  const ranges = [];
  for (const lineNumber of sortedLines) {
    const lastRange = ranges.at(-1);
    if (lastRange && lastRange.end + 1 === lineNumber) {
      lastRange.end = lineNumber;
    } else {
      ranges.push({ start: lineNumber, end: lineNumber });
    }
  }
  return ranges.map((range) => formatLineRange(range.start, range.end));
}

function lineOverlapsLocation(lineNumber, location) {
  return lineNumber >= location.start.line && lineNumber <= location.end.line;
}

function findNearestFunctionName(fileCoverage, lineNumber) {
  const fnMap = fileCoverage.data.fnMap ?? {};
  for (const [id, functionMeta] of Object.entries(fnMap)) {
    if (lineOverlapsLocation(lineNumber, functionMeta.loc) && fileCoverage.data.f?.[id] === 0) {
      return functionMeta.name && functionMeta.name !== '(anonymous)'
        ? functionMeta.name
        : `function at ${formatLineRange(functionMeta.loc.start.line, functionMeta.loc.end.line)}`;
    }
  }
  return '';
}

function collectUncoveredChangedLines(fileCoverage, changedLines) {
  const statementMap = fileCoverage.data.statementMap ?? {};
  const statementCounts = fileCoverage.data.s ?? {};
  return [...changedLines].filter((lineNumber) =>
    Object.entries(statementMap).some(
      ([id, location]) =>
        statementCounts[id] === 0 &&
        lineNumber >= location.start.line &&
        lineNumber <= location.end.line
    )
  );
}

function mappedLocation(location, lineCount) {
  const start = location?.start?.line;
  const end = location?.end?.line;
  return (
    Number.isSafeInteger(start) &&
    Number.isSafeInteger(end) &&
    start > 0 &&
    end >= start &&
    end <= lineCount
  );
}

// Vitest's JSON report contains Istanbul locations after source-map conversion.
function collectUncoveredChangedBranches(fileCoverage, changedLines, lineCount = Infinity) {
  const { branchMap = {}, b: branchCounts = {} } = fileCoverage.data;
  if (Object.keys(branchMap).length !== Object.keys(branchCounts).length) return null;
  const lines = new Set();
  for (const [id, branch] of Object.entries(branchMap)) {
    const counts = branchCounts[id];
    if (
      !Array.isArray(branch?.locations) ||
      !Array.isArray(counts) ||
      counts.length !== branch.locations.length
    )
      return null;
    for (const [index, location] of branch.locations.entries()) {
      if (!mappedLocation(location, lineCount)) return null;
      if (counts[index] !== 0) continue;
      for (const line of changedLines) if (lineOverlapsLocation(line, location)) lines.add(line);
    }
  }
  return [...lines];
}

export function changedBranchNote(file, coverage, changedLines, lineCount) {
  if (!coverage || !changedLines?.size) return '';
  const lines = collectUncoveredChangedBranches(coverage, changedLines, lineCount);
  if (!lines) return file + ': changed branch coverage unknown (invalid source locations)';
  return lines.length
    ? file + ': uncovered changed branches near lines ' + compactLineRanges(lines).join(', ')
    : '';
}

function collectSuggestedProofFiles(relativePath) {
  const directory = relativePath.replace(/\/[^/]+$/u, '');
  const absoluteDirectory = fromRelativePath(directory);
  if (!fs.existsSync(absoluteDirectory) || !fs.statSync(absoluteDirectory).isDirectory()) {
    return [];
  }
  return fs
    .readdirSync(absoluteDirectory)
    .filter((entry) => TEST_FILE_PATTERN.test(entry))
    .map((entry) => `${directory}/${entry}`)
    .sort();
}

export function formatCoverageAdvice(fileCoverage, changedLines, relativePath) {
  if (!fileCoverage || !changedLines || changedLines.size === 0) {
    return '';
  }

  const uncoveredLines = collectUncoveredChangedLines(fileCoverage, changedLines);
  const uncoveredBranches = collectUncoveredChangedBranches(fileCoverage, changedLines);
  const advice = [];

  if (uncoveredLines.length > 0) {
    const firstLine = uncoveredLines[0];
    const nearestFunction = findNearestFunctionName(fileCoverage, firstLine);
    advice.push(
      [
        `Uncovered changed lines: ${compactLineRanges(uncoveredLines).slice(0, 4).join(', ')}`,
        nearestFunction ? `near ${nearestFunction}` : '',
      ]
        .filter(Boolean)
        .join(' ')
    );
  }

  if (!uncoveredBranches)
    advice.push('Changed branch coverage unknown (invalid source locations).');
  if (uncoveredBranches?.length > 0) {
    advice.push(
      `Uncovered changed branches near lines: ${compactLineRanges(uncoveredBranches)
        .slice(0, 4)
        .join(', ')}`
    );
  }

  const proofFiles = collectSuggestedProofFiles(relativePath);
  if (proofFiles.length > 0) {
    advice.push(`Suggested proof: ${proofFiles.slice(0, 4).join(', ')}`);
  }

  return advice.length > 0 ? ` ${advice.join('; ')}.` : '';
}
