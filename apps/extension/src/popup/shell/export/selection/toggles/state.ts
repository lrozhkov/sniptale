import { useMemo, useState } from 'react';

import type { PopupPagePackagePreferenceState } from '../../session/types';
import type { PopupPagePackageSelection } from '../../../../../composition/persistence/popup-export-preferences';

export function usePopupExportPreferenceState(
  initial: PopupPagePackageSelection
): PopupPagePackagePreferenceState {
  const [includeAnnotations, setIncludeAnnotations] = useState(initial.includeAnnotations);
  const [includeJson, setIncludeJson] = useState(initial.includeJson);
  const [includeMarkdown, setIncludeMarkdown] = useState(initial.includeMarkdown);
  const [includeFiles, setIncludeFiles] = useState(initial.includeFiles);
  const [includeImages, setIncludeImages] = useState(initial.includeImages);
  const [includeBasicLogs, setIncludeBasicLogs] = useState(initial.includeBasicLogs);
  const [includePageDiagnostics, setIncludePageDiagnostics] = useState(
    initial.includePageDiagnostics
  );
  const [includeCssDiagnostics, setIncludeCssDiagnostics] = useState(initial.includeCssDiagnostics);
  const [includeFullPageScreenshot, setIncludeFullPageScreenshot] = useState(
    initial.includeFullPageScreenshot
  );
  const [includeViewportScreenshot, setIncludeViewportScreenshot] = useState(
    initial.includeViewportScreenshot === true
  );
  const [includeWebCopy, setIncludeWebCopy] = useState(initial.includeWebCopy);

  return useMemo(
    () => ({
      actions: {
        setIncludeAnnotations,
        setIncludeBasicLogs,
        setIncludeCssDiagnostics,
        setIncludeFiles,
        setIncludeFullPageScreenshot,
        setIncludeViewportScreenshot,
        setIncludePageDiagnostics,
        setIncludeImages,
        setIncludeJson,
        setIncludeMarkdown,
      },
      values: {
        includeAnnotations,
        includeBasicLogs,
        includeCssDiagnostics,
        includeFiles,
        includeFullPageScreenshot,
        includeViewportScreenshot,
        includePageDiagnostics,
        includeImages,
        includeJson,
        includeMarkdown,
      },
      includeWebCopy,
      setIncludeWebCopy,
    }),
    [
      includeAnnotations,
      includeJson,
      includeMarkdown,
      includeFiles,
      includeImages,
      includeBasicLogs,
      includePageDiagnostics,
      includeCssDiagnostics,
      includeFullPageScreenshot,
      includeViewportScreenshot,
      includeWebCopy,
    ]
  );
}
