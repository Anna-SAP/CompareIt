from docx import Document
from docx.oxml import parse_xml
from docx.oxml.ns import nsdecls
from pptx import Presentation
from pptx.util import Inches
from openpyxl import Workbook
import datetime
def doc(v):
    a=v=='a'; d=Document()
    d.add_heading('River Library 河边图书馆',1)
    d.add_paragraph('The library opens at nine o’clock. Visitors may borrow %s books — “no exceptions”.'%('five' if a else 'ten'))
    d.add_paragraph('图书馆每天早上%s开门，读者可以在前台办理借书证。'%('九点' if a else '八点半'))
    d.add_paragraph('Quiet room on floor 2',style='List Bullet'); d.add_paragraph('二楼是安静阅览室',style='List Bullet')
    if not a: d.add_paragraph('A new café corner is open on the ground floor.')
    t=d.add_table(3,3)
    for r,row in enumerate([['Day','Open','备注'],['Monday','9:00',''],['星期日','','闭馆' if a else '开放半天']]):
        for c,x in enumerate(row): t.cell(r,c).text=x
    p=d.add_paragraph('Tracked edits: keep ')
    p._p.append(parse_xml('<w:del %s w:id="1" w:author="x" w:date="2026-01-01T00:00:00Z"><w:r><w:delText xml:space="preserve">removed words </w:delText></w:r></w:del>'%nsdecls('w')))
    p._p.append(parse_xml('<w:ins %s w:id="2" w:author="x" w:date="2026-01-01T00:00:00Z"><w:r><w:t xml:space="preserve">accepted words </w:t></w:r></w:ins>'%nsdecls('w')))
    p.add_run('here.')
    d.add_paragraph('Last line: naïve café, 100 €.')
    d.sections[0].header.paragraphs[0].text='Header 页眉'
    d.save(f'doc-{v}.docx')
def ppt(v):
    a=v=='a'; p=Presentation(); s=p.slides.add_slide(p.slide_layouts[1]); s.shapes.title.text='River plan 河流计划'
    s.placeholders[1].text='First point\n第二点：%s河岸'%('清理' if a else '加固'); s.notes_slide.notes_text_frame.text='Speaker note 讲稿'
    s=p.slides.add_slide(p.slide_layouts[5]); s.shapes.title.text='Budget'
    t=s.shapes.add_table(2,2,Inches(1),Inches(2),Inches(6),Inches(1)).table
    t.cell(0,0).text='Item';t.cell(0,1).text='Cost';t.cell(1,0).text='木船';t.cell(1,1).text='300' if a else '450'
    s.shapes.add_textbox(Inches(1),Inches(4),Inches(4),Inches(1)).text_frame.text='Free text box'
    p.save(f'slides-{v}.pptx')
def xls(v):
    a=v=='a'; w=Workbook(); s=w.active; s.title='Stock'
    for r in [['Item','Qty','Date','备注'],['Tea',12 if a else 15,datetime.date(2026,3,5),'新茶'],['Cups',3.5,datetime.date(2026,11,20),None]]: s.append(r)
    s['C2'].number_format=s['C3'].number_format='yyyy-mm-dd'
    w.create_sheet('Second')['A1']='第二张表'; w.save(f'sheet-{v}.xlsx')
for v in 'ab': doc(v);ppt(v);xls(v)
