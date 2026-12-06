import type React from 'react';
import { renderHighlightedJSON } from '../json/render';
import type { JsonPreviewProps } from '../preview/types';

type JsonPreviewBodyProps = Pick<JsonPreviewProps, 'formattedJSON' | 'jsonPreviewRef'>;

export function JsonPreviewBody({ formattedJSON, jsonPreviewRef }: JsonPreviewBodyProps) {
  return (
    <pre ref={jsonPreviewRef as React.Ref<HTMLPreElement>} className="sniptale-json-preview">
      {renderHighlightedJSON(formattedJSON)}
    </pre>
  );
}
