import ts from 'typescript';
import { resolve } from 'node:path';

// Only the package builder needs the compiler. Gallery remains the authority for values and geometry.
export function describeEditorTracks() {
  const path = resolve('apps/extension/src/features/video/review/types.ts');
  const program = ts.createProgram([path], {
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    resolveJsonModule: true,
    skipLibCheck: true,
    types: [],
  });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(path);
  const declaration = source.statements.find(
    (node) => ts.isInterfaceDeclaration(node) && node.name.text === 'ReviewDocument'
  );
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
  return types;
}
