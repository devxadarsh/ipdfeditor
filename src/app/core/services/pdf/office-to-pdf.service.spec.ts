import { TestBed } from '@angular/core/testing';
import { PDFDocument } from 'pdf-lib';
import { OfficeToPdfService } from './office-to-pdf.service';
import { writeXlsx } from '../../utilities/xlsx.util';
import { createZip } from '../../utilities/zip.util';

describe('OfficeToPdfService', () => {
  let service: OfficeToPdfService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(OfficeToPdfService);
  });

  it('converts an XLSX workbook into a valid PDF', async () => {
    const xlsxBytes = writeXlsx([
      {
        name: 'Summary',
        rows: [
          ['Item', 'Qty'],
          ['Widget', 5],
        ],
      },
    ]);
    const pdfBytes = await service.xlsxToPdf(xlsxBytes);
    const doc = await PDFDocument.load(pdfBytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);
  });

  it('converts a minimal PPTX deck into a PDF preserving slide size', async () => {
    const enc = new TextEncoder();
    const pptxBytes = createZip([
      {
        path: 'ppt/presentation.xml',
        data: enc.encode(
          `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
           <p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
             <p:sldSz cx="12192000" cy="6858000"/>
           </p:presentation>`,
        ),
      },
      {
        path: 'ppt/slides/slide1.xml',
        data: enc.encode(
          `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
           <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"
                  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
             <p:cSld><p:spTree><p:sp>
               <p:spPr><a:xfrm><a:off x="914400" y="914400"/><a:ext cx="9144000" cy="1828800"/></a:xfrm></p:spPr>
               <p:txBody><a:p><a:r><a:rPr sz="2400" b="1"/><a:t>Hello Slide</a:t></a:r></a:p></p:txBody>
             </p:sp></p:spTree></p:cSld>
           </p:sld>`,
        ),
      },
    ]);

    const pdfBytes = await service.pptxToPdf(pptxBytes);
    const doc = await PDFDocument.load(pdfBytes);
    expect(doc.getPageCount()).toBe(1);
    const size = doc.getPage(0).getSize();
    expect(Math.round(size.width)).toBe(960);
    expect(Math.round(size.height)).toBe(540);
  });

  it('rejects PPTX archives without slides', async () => {
    const emptyZip = createZip([
      { path: 'ppt/presentation.xml', data: new TextEncoder().encode('<p:presentation/>') },
    ]);
    await expectAsync(service.pptxToPdf(emptyZip)).toBeRejected();
  });
});
