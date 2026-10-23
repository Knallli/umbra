export const render = jest.fn().mockResolvedValue('file:///mock/render.jpg');
export const autoEnhance = jest.fn().mockResolvedValue({ exposure: 0.3 });
export const readMetadata = jest.fn().mockResolvedValue({ width: 6000, height: 4000 });
