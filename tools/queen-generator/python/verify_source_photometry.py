"""Offline admission: replay both sampling orders and compare every payload byte."""
import argparse
import json
import os
from pathlib import Path
import numpy as np
from fit_observed_hair_outline import record, need
from source_photometry import verify, checked, input_document
import prepare_observed_contact_photo as contact
import prepare_observed_hair_coverage as coverage
import prepare_observed_inner_hairline as inner_hairline


def verify_records(value):
    if isinstance(value, dict):
        if set(value) == {'path','sha256','bytes'}:
            checked(value)
        else:
            for child in value.values(): verify_records(child)
    elif isinstance(value, list):
        for child in value: verify_records(child)


def content_identity(value):
    """Output directories may differ; every file's content and metadata must not."""
    if isinstance(value,dict):
        if set(value)=={'path','sha256','bytes'}:
            return {k:value[k] for k in ['sha256','bytes']}
        return {k:content_identity(v) for k,v in value.items()}
    if isinstance(value,list):return [content_identity(v) for v in value]
    return value


def validate_sampling_input(spec,name):
    records={'projection','canthalComparison','sourceNormalized','actualLabels','sourceAlignedLabels','photometricPreparation'}
    records.update({'baseRgba','nativeSkinOwnership'} if name=='material' else {'nativeMatte','foregroundRecovery','baseLabels','nativeSkinOwnership'})
    policies={'protectedSemanticClasses','protectedFeatherPixels','regions','nativeSkinInteriorGuard','emitNativeSamplingDomain','innerHairline'} if name=='material' else {'verticalSupport'}
    need(set(spec)<=records|policies|{'kind'},'Unknown photometric sampling input field')
    def numeric(value):
        if isinstance(value,list):return all(numeric(v) for v in value)
        return type(value) in (int,float) and np.isfinite(value)
    for key in records & set(spec):checked(spec[key])
    for key in {'protectedSemanticClasses','protectedFeatherPixels','verticalSupport'} & set(spec):
        need(numeric(spec[key]),'Finite numeric sampling policy required')
    if 'emitNativeSamplingDomain' in spec:need(type(spec['emitNativeSamplingDomain']) is bool,'Boolean domain export required')
    if 'nativeSkinInteriorGuard' in spec:
        policy=spec['nativeSkinInteriorGuard'];need(set(policy)=={'kind','fullContactPixels','preserveInteriorPixels'},'Unknown native ownership field')
        need(numeric(policy['fullContactPixels']) and numeric(policy['preserveInteriorPixels']),'Numeric ownership policy required')
    if 'innerHairline' in spec:
        policy=spec['innerHairline'];need(set(policy)=={'regionIndex','box','feather','preserveInteriorPixels'} and all(numeric(v) for v in policy.values()),'Unknown inner hairline policy field')
    for region in spec.get('regions',[]):
        need(set(region)-{'name','id'} in ({'box','feather'},{'box','feather','outerHairGuard'}) and numeric(region['box']) and numeric(region['feather']),'Unknown material region field')
        for key in {'name','id'}&set(region):need(isinstance(region[key],str) and 1<=len(region[key])<=128,'Bounded region label required')
        if 'outerHairGuard' in region:
            guard=region['outerHairGuard'];need(set(guard)=={'axis','side','coordinateSupport'} and numeric(guard['axis']) and numeric(guard['coordinateSupport']) and guard['side'] in ['high','low'],'Unknown exterior guard field')


def replay_native_material(file,output,request):
    need(set(request) in ({'kind','material'},{'kind','material','coverage'}),'Exact native material replay request required')
    output.mkdir()
    for name in ['material']+(['coverage'] if 'coverage' in request else []):
        report=json.loads(checked(request[name]).read_text());spec=json.loads(checked(report['input']).read_text())
        validate_sampling_input(spec,name)
        need('photometricPreparation' not in report and 'photometricPreparation' not in spec,
             'Undeclared photometry in native observed material')
        verify_records(report);verify_records(spec)
        module=coverage if name=='coverage' else inner_hairline if 'innerHairline' in spec else contact
        need(checked(report['tool']).read_bytes()==Path(module.__file__).read_bytes(),'Native material sampling implementation differs')
        result=module.prepare(report['input']['path'],output/name)
        need(content_identity(result)==content_identity(report),'Native material report/pixels/domain fail exact replay')
        verify_records(report);verify_records(spec)
    result=dict(kind='queen.source-material-admitted.v1',request=record(file),exactReplay=True,alphaAndConfidenceExact=True,productionAccepted=False)
    (output/'report.json').write_text(json.dumps(result,indent=2)+'\n');return result


def replay(file, output):
    file, output = Path(file).absolute(), Path(output).resolve()
    scope = Path(os.environ['QUEEN_OFFLINE_STAGE_ROOT']).resolve()
    need(output.is_relative_to(scope) and not output.exists(), 'Fresh confined replay output required')
    request,request_record=input_document(file)
    if request.get('kind')=='queen.source-material-admission.v1':
        return replay_native_material(file,output,request)
    need(set(request)=={'kind','receipt','material','coverage'} and request['kind']=='queen.source-photometry-admission.v1',
         'Exact photometry admission request required')
    verify_records(request); receipt=verify(request['receipt'])
    output.mkdir()
    snapshots=[]
    for name, module, field in [('material',contact,'rgba'),('coverage',coverage,'pixels')]:
        report=json.loads(checked(request[name]).read_text()); spec=json.loads(checked(report['input']).read_text())
        validate_sampling_input(spec,name)
        if name=='material' and 'innerHairline' in spec:
            module=inner_hairline
        verify_records(report); verify_records(spec)
        need(report.get('photometricPreparation')==spec.get('photometricPreparation')==request['receipt'],
             'Both sampling paths must consume the identical photometry receipt')
        tool=checked(report['tool']); current=Path(module.__file__).resolve()
        need(tool.read_bytes()==current.read_bytes(), 'Sampling implementation changed since preparation')
        snapshots.append(record(current))
        result=module.prepare(report['input']['path'],output/(name+'-replay'))
        need(content_identity(result)==content_identity(report),
             'Photometry report metadata/domain differs from actual replay')
        need(result['crop']==report['crop'] and checked(result[field]).read_bytes()==checked(report[field]).read_bytes(),
             'Photometry sampling payload fails exact replay')
        if name=='coverage':
            need(checked(result['confidence']).read_bytes()==checked(report['confidence']).read_bytes(),
                 'Photometry confidence payload fails exact replay')
        baseline=dict(spec); baseline.pop('photometricPreparation')
        prior=json.loads(checked(receipt['antecedents'][name]['preparation']).read_text())
        prior_input=json.loads(checked(prior['input']).read_text())
        need(baseline==prior_input,'Photometry sampling input differs from its historical antecedent')
        baseline_path=output/(name+'-baseline-input.json'); baseline_path.write_text(json.dumps(baseline))
        unmodified=module.prepare(baseline_path,output/(name+'-baseline'))
        need(unmodified['crop']==prior['crop'] and checked(unmodified[field]).read_bytes()==checked(prior[field]).read_bytes(),
             'Uncorrected replay differs from historical material/coverage payload')
        need(unmodified['crop']==result['crop'], 'Photometry changed sampling geometry/crop')
        actual=np.frombuffer(checked(result[field]).read_bytes(),np.uint8).reshape(-1,4)
        original=np.frombuffer(checked(unmodified[field]).read_bytes(),np.uint8).reshape(-1,4)
        need(np.array_equal(actual[:,3],original[:,3]) and np.all(actual[:,:3]<=actual[:,3,None]),
             'Photometry changed alpha or violated premultiplication')
        if name=='coverage':
            need(checked(prior['confidence']).read_bytes()==checked(unmodified['confidence']).read_bytes(),
                 'Uncorrected confidence differs from historical payload')
            need(checked(unmodified['confidence']).read_bytes()==checked(result['confidence']).read_bytes(),
                 'Photometry changed observation confidence')
        for key in ['nativeSamplingDomain','nativeSkinInteriorGuard']:
            if key in result:
                record_key='pixels' if key=='nativeSamplingDomain' else 'confidence'
                need(checked(result[key][record_key]).read_bytes()==checked(unmodified[key][record_key]).read_bytes(),
                     'Photometry changed native sampling domain/ownership')
        verify_records(report); verify_records(spec)
    verify(request['receipt']); verify_records(request)
    for item in snapshots: checked(item)
    checked(request_record)
    result=dict(kind='queen.source-photometry-admitted.v1',request=request_record,exactReplay=True,
                alphaAndConfidenceExact=True,productionAccepted=False)
    (output/'report.json').write_text(json.dumps(result,indent=2)+'\n')
    return result


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--input',required=True);parser.add_argument('--output',required=True)
    args=parser.parse_args();print(json.dumps(replay(args.input,args.output)))
