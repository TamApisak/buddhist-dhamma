/* สร้างโดย tools/journal-pages.swift อย่าแก้ด้วยมือ
   ภาพหน้าวารสารของแต่ละฉบับ: assets/journals/pages/<รหัส>/001.png ...
   types บอกชนิดไฟล์ของแต่ละหน้าตามลำดับ (p = .png, j = .jpg) width/height คือขนาดภาพหน้าแรก
   offset: เลขหน้าที่พิมพ์ในวารสาร + offset = ลำดับหน้าในไฟล์ PDF  pdfBytes: ขนาดไฟล์ PDF */
window.JOURNAL_PAGES = {
  "y1-n1": { "pages": 75, "width": 1100, "height": 1557, "offset": 10, "pdfBytes": 1797082, "types": "jjjpjpjjppjjjjjpjpjjjjpjppppjppppppppppppppjppppppjpjppjppppjppppjppppppppp" },
  "y1-n2": { "pages": 71, "width": 1100, "height": 1557, "offset": 9, "pdfBytes": 2246101, "types": "jjjpjpjjpjppjppppjpppjjjjjjjjjjjjjjpjpppppppppjpjppjppppjppppjppppppppp" },
  "y1-n3": { "pages": 72, "width": 1100, "height": 1557, "offset": 9, "pdfBytes": 2517985, "types": "jjjpjpjjpjjpjppppjppppjppppppppjpjjpjjjjjjjjjjjjpjppjppppjppppjppppppppp" }
};
