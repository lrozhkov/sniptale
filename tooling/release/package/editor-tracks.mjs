import ts from 'typescript';
import { resolve } from 'node:path';

// Only the package builder needs the compiler. Gallery remains the authority for values and geometry.
function extractReviewSpeedRates(program, checker, speedPath) {
  const speedSource = program.getSourceFile(speedPath);
  if (!speedSource) throw new Error('missing-speed-source');
  const declaration = speedSource.statements.find(
    (node) => ts.isTypeAliasDeclaration(node) && node.name.text === 'ReviewSpeedRate'
  );
  if (!declaration) throw new Error('missing-review-speed-rate');
  const type = checker.getTypeAtLocation(declaration);
  const members = type.isUnion() ? type.types : [type];
  if (!members.length) throw new Error('invalid-review-speed-rates');
  const values = members.map((member) => {
    if (
      !member.isNumberLiteral() ||
      typeof member.value !== 'number' ||
      !Number.isFinite(member.value) ||
      member.value <= 0
    ) {
      throw new Error('invalid-review-speed-rates');
    }
    return member.value;
  });
  if (new Set(values).size !== values.length) throw new Error('duplicate-review-speed-rates');
  values.sort((a, b) => a - b);
  return {
    type: values.join(' | '),
    values,
  };
}

export function describeEditorTracks({ typesPath, speedPath } = {}) {
  const path = resolve(typesPath ?? 'apps/extension/src/features/video/review/types.ts');
  const speedFile = resolve(speedPath ?? 'apps/extension/src/features/video/review/speed.ts');
  const program = ts.createProgram([path, speedFile], {
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    resolveJsonModule: true,
    skipLibCheck: true,
    types: [],
  });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(path);
  if (!source) throw new Error('missing-review-types-source');
  const declaration = source.statements.find(
    (node) => ts.isInterfaceDeclaration(node) && node.name.text === 'ReviewDocument'
  );
  if (!declaration) throw new Error('missing-review-document-declaration');
  const types = [];
  const seen = new Map();
  function describe(input) {
    const type = checker.getNonNullableType(input);
    if (seen.has(type)) return seen.get(type);
    const index = types.length;
    const entry = { type: checker.typeToString(type, undefined, ts.TypeFormatFlags.NoTruncation) };
    seen.set(type, index);
    types.push(entry);
    if (checker.isArrayType(type) || checker.isTupleType(type)) {
      entry.items = describe(checker.getIndexTypeOfType(type, ts.IndexKind.Number));
    } else if (type.isUnion()) {
      if (
        type.types.some(
          (member) => member.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection)
        )
      )
        entry.variants = type.types.map(describe);
      else if (type.types.every((member) => member.isLiteral()))
        entry.values = type.types.map((member) => member.value);
    } else if (type.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection)) {
      entry.fields = Object.fromEntries(
        checker.getPropertiesOfType(type).map((property) => {
          const child = checker.getTypeOfSymbolAtLocation(
            property,
            property.valueDeclaration ?? declaration
          );
          const description = ts.displayPartsToString(property.getDocumentationComment(checker));
          return [
            property.name,
            {
              ref: describe(child),
              optional: Boolean(property.flags & ts.SymbolFlags.Optional),
              description,
            },
          ];
        })
      );
      const additional = checker.getIndexTypeOfType(type, ts.IndexKind.String);
      if (additional) entry.additional = describe(additional);
    }
    return index;
  }
  const root = types[describe(checker.getTypeAtLocation(declaration))];
  const { advancedContent, ...timeline } = root.fields;
  root.fields = { ...types[advancedContent.ref].fields, ...timeline };
  delete root.fields.schemaVersion;
  const speedRateEntry = extractReviewSpeedRates(program, checker, speedFile);
  const editsItemsRef = types[root.fields.edits?.ref]?.items;
  const editVariants = types[editsItemsRef]?.variants?.map((ref) => types[ref]) ?? [];
  const speedVariants = editVariants.filter(
    (variant) => types[variant.fields?.kind?.ref]?.type === '"speed"' && variant.fields?.rate
  );
  if (speedVariants.length !== 1) throw new Error('missing-speed-edit-rate');
  const speedRateIndex = types.length;
  types.push(speedRateEntry);
  speedVariants[0].fields.rate = {
    ...speedVariants[0].fields.rate,
    ref: speedRateIndex,
  };
  return types;
}
