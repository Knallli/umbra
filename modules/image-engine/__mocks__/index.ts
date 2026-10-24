export const render = jest.fn().mockResolvedValue('file:///mock/render.jpg');
export const autoEnhance = jest.fn().mockResolvedValue({ exposure: 0.3 });
export const readMetadata = jest.fn().mockResolvedValue({ width: 6000, height: 4000 });
export const histogram = jest.fn().mockResolvedValue({
  r: new Array(64).fill(0),
  g: new Array(64).fill(0),
  b: new Array(64).fill(0),
  luma: new Array(64).fill(0),
  clipShadows: 0,
  clipHighlights: 0,
});
export const analyze = jest.fn().mockResolvedValue({ version: 1, width: 1024, height: 683, faces: [], failed: [] });
export const subjectMask = jest.fn().mockResolvedValue(null);
export const ImageEngineView = 'ImageEngineView';
export const MODELS = [];
export const maskEncode = jest.fn().mockResolvedValue(undefined);
export const maskFromPrompts = jest.fn().mockResolvedValue(null);
export const modelStatus = jest.fn().mockResolvedValue({ state: 'missing', bytes: 0, total: 0 });
export const downloadModel = jest.fn().mockResolvedValue(undefined);
export const cancelModelDownload = jest.fn().mockResolvedValue(undefined);
export const deleteModel = jest.fn().mockResolvedValue(undefined);
export const onModelProgress = jest.fn().mockReturnValue({ remove: jest.fn() });
export const mergePhotos = jest.fn().mockResolvedValue({ uri: 'file:///mock/merge.tiff', width: 6000, height: 4000 });
export const cancelMerge = jest.fn().mockResolvedValue(undefined);
export const onMergeProgress = jest.fn().mockReturnValue({ remove: jest.fn() });
