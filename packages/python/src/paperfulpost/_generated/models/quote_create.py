from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field
import json
from .. import types

from ..types import UNSET, Unset

from ..models.quote_create_attestation_type_1 import QuoteCreateAttestationType1
from ..models.quote_create_branding import QuoteCreateBranding
from ..models.quote_create_delivery import QuoteCreateDelivery
from ..models.quote_create_keep_envelope_image_type_1 import QuoteCreateKeepEnvelopeImageType1
from ..types import UNSET, Unset
from typing import cast

if TYPE_CHECKING:
  from ..models.metadata import Metadata
  from ..models.quote_create_original_type_0 import QuoteCreateOriginalType0
  from ..models.quote_create_original_type_1 import QuoteCreateOriginalType1
  from ..models.quote_create_signer import QuoteCreateSigner
  from ..models.signature_field_anchor import SignatureFieldAnchor
  from ..models.signature_field_rect import SignatureFieldRect





T = TypeVar("T", bound="QuoteCreate")



@_attrs_define
class QuoteCreate:
    """ 
        Attributes:
            file (str | Unset):
            page_count (float | str | Unset):
            signer (QuoteCreateSigner | Unset):
            delivery (QuoteCreateDelivery | Unset): mail_with_return_envelope holds at most 4 pages, counting a signature
                page we add and the unbranded return sheet; more fails with page_limit_for_return_envelope. A live mail delivery
                verifies the address first, and fails with outbound_capacity when the month is full. For either mail delivery,
                address line1 and line2 together are at most 50 characters. email needs the email_delivery feature and
                signer.email, and emails the signer link once the request is created: in live mode to signer.email; in test mode
                only to your account's own email address, marked [TEST], and never to the signer. Either fails with
                outbound_capacity when the signer email share is used up. Default: QuoteCreateDelivery.LINK.
            branding (QuoteCreateBranding | Unset):  Default: QuoteCreateBranding.STANDARD.
            attestation (bool | QuoteCreateAttestationType1 | Unset):  Default: False.
            original (QuoteCreateOriginalType0 | QuoteCreateOriginalType1 | Unset):
            expires_in_days (float | str | Unset):  Default: 60.0.
            scan_retention_days (float | str | Unset):  Default: 365.0.
            keep_envelope_image (bool | QuoteCreateKeepEnvelopeImageType1 | Unset):  Default: False.
            signature_fields (list[SignatureFieldAnchor | SignatureFieldRect] | Unset): Where the signer signs, beside the
                text tags {{sign}}, {{sign:Label}} and {{date}} found in the PDF. With no tags and no fields, a signature page
                is appended.
            webhook_endpoint (str | Unset):
            metadata (Metadata | Unset): Any JSON object up to 4 KB serialized, 5 levels deep and 50 keys. No personal data.
                On signature requests, top-level string values can be filtered on.
     """

    file: str | Unset = UNSET
    page_count: float | str | Unset = UNSET
    signer: QuoteCreateSigner | Unset = UNSET
    delivery: QuoteCreateDelivery | Unset = QuoteCreateDelivery.LINK
    branding: QuoteCreateBranding | Unset = QuoteCreateBranding.STANDARD
    attestation: bool | QuoteCreateAttestationType1 | Unset = False
    original: QuoteCreateOriginalType0 | QuoteCreateOriginalType1 | Unset = UNSET
    expires_in_days: float | str | Unset = 60.0
    scan_retention_days: float | str | Unset = 365.0
    keep_envelope_image: bool | QuoteCreateKeepEnvelopeImageType1 | Unset = False
    signature_fields: list[SignatureFieldAnchor | SignatureFieldRect] | Unset = UNSET
    webhook_endpoint: str | Unset = UNSET
    metadata: Metadata | Unset = UNSET
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        from ..models.metadata import Metadata # noqa: PLC0415
        from ..models.quote_create_original_type_0 import QuoteCreateOriginalType0 # noqa: PLC0415
        from ..models.quote_create_original_type_1 import QuoteCreateOriginalType1 # noqa: PLC0415
        from ..models.quote_create_signer import QuoteCreateSigner # noqa: PLC0415
        from ..models.signature_field_anchor import SignatureFieldAnchor # noqa: PLC0415
        from ..models.signature_field_rect import SignatureFieldRect # noqa: PLC0415
        file = self.file

        page_count: float | str | Unset
        if isinstance(self.page_count, Unset):
            page_count = UNSET
        else:
            page_count = self.page_count

        signer: dict[str, Any] | Unset = UNSET
        if not isinstance(self.signer, Unset):
            signer = self.signer.to_dict()

        delivery: str | Unset = UNSET
        if not isinstance(self.delivery, Unset):
            delivery = self.delivery.value


        branding: str | Unset = UNSET
        if not isinstance(self.branding, Unset):
            branding = self.branding.value


        attestation: bool | str | Unset
        if isinstance(self.attestation, Unset):
            attestation = UNSET
        elif isinstance(self.attestation, QuoteCreateAttestationType1):
            attestation = self.attestation.value
        else:
            attestation = self.attestation

        original: dict[str, Any] | Unset
        if isinstance(self.original, Unset):
            original = UNSET
        elif isinstance(self.original, QuoteCreateOriginalType0):
            original = self.original.to_dict()
        else:
            original = self.original.to_dict()


        expires_in_days: float | str | Unset
        if isinstance(self.expires_in_days, Unset):
            expires_in_days = UNSET
        else:
            expires_in_days = self.expires_in_days

        scan_retention_days: float | str | Unset
        if isinstance(self.scan_retention_days, Unset):
            scan_retention_days = UNSET
        else:
            scan_retention_days = self.scan_retention_days

        keep_envelope_image: bool | str | Unset
        if isinstance(self.keep_envelope_image, Unset):
            keep_envelope_image = UNSET
        elif isinstance(self.keep_envelope_image, QuoteCreateKeepEnvelopeImageType1):
            keep_envelope_image = self.keep_envelope_image.value
        else:
            keep_envelope_image = self.keep_envelope_image

        signature_fields: list[dict[str, Any]] | Unset = UNSET
        if not isinstance(self.signature_fields, Unset):
            signature_fields = []
            for signature_fields_item_data in self.signature_fields:
                signature_fields_item: dict[str, Any]
                if isinstance(signature_fields_item_data, SignatureFieldRect):
                    signature_fields_item = signature_fields_item_data.to_dict()
                else:
                    signature_fields_item = signature_fields_item_data.to_dict()

                signature_fields.append(signature_fields_item)



        webhook_endpoint = self.webhook_endpoint

        metadata: dict[str, Any] | Unset = UNSET
        if not isinstance(self.metadata, Unset):
            metadata = self.metadata.to_dict()


        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
        })
        if file is not UNSET:
            field_dict["file"] = file
        if page_count is not UNSET:
            field_dict["page_count"] = page_count
        if signer is not UNSET:
            field_dict["signer"] = signer
        if delivery is not UNSET:
            field_dict["delivery"] = delivery
        if branding is not UNSET:
            field_dict["branding"] = branding
        if attestation is not UNSET:
            field_dict["attestation"] = attestation
        if original is not UNSET:
            field_dict["original"] = original
        if expires_in_days is not UNSET:
            field_dict["expires_in_days"] = expires_in_days
        if scan_retention_days is not UNSET:
            field_dict["scan_retention_days"] = scan_retention_days
        if keep_envelope_image is not UNSET:
            field_dict["keep_envelope_image"] = keep_envelope_image
        if signature_fields is not UNSET:
            field_dict["signature_fields"] = signature_fields
        if webhook_endpoint is not UNSET:
            field_dict["webhook_endpoint"] = webhook_endpoint
        if metadata is not UNSET:
            field_dict["metadata"] = metadata

        return field_dict


    def to_multipart(self) -> types.RequestFiles:
        from ..models.metadata import Metadata # noqa: PLC0415
        from ..models.quote_create_original_type_0 import QuoteCreateOriginalType0 # noqa: PLC0415
        from ..models.quote_create_original_type_1 import QuoteCreateOriginalType1 # noqa: PLC0415
        from ..models.quote_create_signer import QuoteCreateSigner # noqa: PLC0415
        from ..models.signature_field_anchor import SignatureFieldAnchor # noqa: PLC0415
        from ..models.signature_field_rect import SignatureFieldRect # noqa: PLC0415
        files: types.RequestFiles = []

        if not isinstance(self.file, Unset):
            files.append(("file", (None, str(self.file).encode(), "text/plain")))



        if not isinstance(self.page_count, Unset):
            if isinstance(self.page_count, float):

                files.append(("page_count", (None, str(self.page_count).encode(), "text/plain")))
            else:
                files.append(("page_count", (None, str(self.page_count).encode(), "text/plain")))


        if not isinstance(self.signer, Unset):
            files.append(("signer", (None, json.dumps( self.signer.to_dict()).encode(), "application/json")))



        if not isinstance(self.delivery, Unset):
            files.append(("delivery",  (None, str(self.delivery.value).encode(), "text/plain")))



        if not isinstance(self.branding, Unset):
            files.append(("branding",  (None, str(self.branding.value).encode(), "text/plain")))



        if not isinstance(self.attestation, Unset):
            if isinstance(self.attestation, bool):

                files.append(("attestation", (None, str(self.attestation).encode(), "text/plain")))
            else:
                files.append(("attestation",  (None, str(self.attestation.value).encode(), "text/plain")))


        if not isinstance(self.original, Unset):
            if isinstance(self.original, QuoteCreateOriginalType0):

                files.append(("original", (None, json.dumps( self.original.to_dict()).encode(), "application/json")))
            else:
                files.append(("original", (None, json.dumps( self.original.to_dict()).encode(), "application/json")))


        if not isinstance(self.expires_in_days, Unset):
            if isinstance(self.expires_in_days, float):

                files.append(("expires_in_days", (None, str(self.expires_in_days).encode(), "text/plain")))
            else:
                files.append(("expires_in_days", (None, str(self.expires_in_days).encode(), "text/plain")))


        if not isinstance(self.scan_retention_days, Unset):
            if isinstance(self.scan_retention_days, float):

                files.append(("scan_retention_days", (None, str(self.scan_retention_days).encode(), "text/plain")))
            else:
                files.append(("scan_retention_days", (None, str(self.scan_retention_days).encode(), "text/plain")))


        if not isinstance(self.keep_envelope_image, Unset):
            if isinstance(self.keep_envelope_image, bool):

                files.append(("keep_envelope_image", (None, str(self.keep_envelope_image).encode(), "text/plain")))
            else:
                files.append(("keep_envelope_image",  (None, str(self.keep_envelope_image.value).encode(), "text/plain")))


        if not isinstance(self.signature_fields, Unset):
            for signature_fields_item_element in self.signature_fields:
                if isinstance(signature_fields_item_element, SignatureFieldRect):

                    files.append(("signature_fields", (None, json.dumps( signature_fields_item_element.to_dict()).encode(), "application/json")))
                else:
                    files.append(("signature_fields", (None, json.dumps( signature_fields_item_element.to_dict()).encode(), "application/json")))



        if not isinstance(self.webhook_endpoint, Unset):
            files.append(("webhook_endpoint", (None, str(self.webhook_endpoint).encode(), "text/plain")))



        if not isinstance(self.metadata, Unset):
            files.append(("metadata", (None, json.dumps( self.metadata.to_dict()).encode(), "application/json")))




        for prop_name, prop in self.additional_properties.items():
            files.append((prop_name, (None, str(prop).encode(), "text/plain")))



        return files


    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.metadata import Metadata # noqa: PLC0415
        from ..models.quote_create_original_type_0 import QuoteCreateOriginalType0 # noqa: PLC0415
        from ..models.quote_create_original_type_1 import QuoteCreateOriginalType1 # noqa: PLC0415
        from ..models.quote_create_signer import QuoteCreateSigner # noqa: PLC0415
        from ..models.signature_field_anchor import SignatureFieldAnchor # noqa: PLC0415
        from ..models.signature_field_rect import SignatureFieldRect # noqa: PLC0415
        d = dict(src_dict)
        file = d.pop("file", UNSET)

        def _parse_page_count(data: object) -> float | str | Unset:
            if isinstance(data, Unset):
                return data
            return cast(float | str | Unset, data)

        page_count = _parse_page_count(d.pop("page_count", UNSET))


        _signer = d.pop("signer", UNSET)
        signer: QuoteCreateSigner | Unset
        if isinstance(_signer,  Unset):
            signer = UNSET
        else:
            signer = QuoteCreateSigner.from_dict(_signer)




        _delivery = d.pop("delivery", UNSET)
        delivery: QuoteCreateDelivery | Unset
        if isinstance(_delivery,  Unset):
            delivery = UNSET
        else:
            delivery = QuoteCreateDelivery(_delivery)




        _branding = d.pop("branding", UNSET)
        branding: QuoteCreateBranding | Unset
        if isinstance(_branding,  Unset):
            branding = UNSET
        else:
            branding = QuoteCreateBranding(_branding)




        def _parse_attestation(data: object) -> bool | QuoteCreateAttestationType1 | Unset:
            if isinstance(data, Unset):
                return data
            try:
                if not isinstance(data, str):
                    raise TypeError()
                attestation_type_1 = QuoteCreateAttestationType1(data)



                return attestation_type_1
            except (TypeError, ValueError, AttributeError, KeyError):
                pass
            return cast(bool | QuoteCreateAttestationType1 | Unset, data)

        attestation = _parse_attestation(d.pop("attestation", UNSET))


        def _parse_original(data: object) -> QuoteCreateOriginalType0 | QuoteCreateOriginalType1 | Unset:
            if isinstance(data, Unset):
                return data
            try:
                if not isinstance(data, dict):
                    raise TypeError()
                original_type_0 = QuoteCreateOriginalType0.from_dict(data)



                return original_type_0
            except (TypeError, ValueError, AttributeError, KeyError):
                pass
            if not isinstance(data, dict):
                raise TypeError()
            original_type_1 = QuoteCreateOriginalType1.from_dict(data)



            return original_type_1

        original = _parse_original(d.pop("original", UNSET))


        def _parse_expires_in_days(data: object) -> float | str | Unset:
            if isinstance(data, Unset):
                return data
            return cast(float | str | Unset, data)

        expires_in_days = _parse_expires_in_days(d.pop("expires_in_days", UNSET))


        def _parse_scan_retention_days(data: object) -> float | str | Unset:
            if isinstance(data, Unset):
                return data
            return cast(float | str | Unset, data)

        scan_retention_days = _parse_scan_retention_days(d.pop("scan_retention_days", UNSET))


        def _parse_keep_envelope_image(data: object) -> bool | QuoteCreateKeepEnvelopeImageType1 | Unset:
            if isinstance(data, Unset):
                return data
            try:
                if not isinstance(data, str):
                    raise TypeError()
                keep_envelope_image_type_1 = QuoteCreateKeepEnvelopeImageType1(data)



                return keep_envelope_image_type_1
            except (TypeError, ValueError, AttributeError, KeyError):
                pass
            return cast(bool | QuoteCreateKeepEnvelopeImageType1 | Unset, data)

        keep_envelope_image = _parse_keep_envelope_image(d.pop("keep_envelope_image", UNSET))


        _signature_fields = d.pop("signature_fields", UNSET)
        signature_fields: list[SignatureFieldAnchor | SignatureFieldRect] | Unset = UNSET
        if _signature_fields is not UNSET:
            signature_fields = []
            for signature_fields_item_data in _signature_fields:
                def _parse_signature_fields_item(data: object) -> SignatureFieldAnchor | SignatureFieldRect:
                    try:
                        if not isinstance(data, dict):
                            raise TypeError()
                        signature_fields_item_type_0 = SignatureFieldRect.from_dict(data)



                        return signature_fields_item_type_0
                    except (TypeError, ValueError, AttributeError, KeyError):
                        pass
                    if not isinstance(data, dict):
                        raise TypeError()
                    signature_fields_item_type_1 = SignatureFieldAnchor.from_dict(data)



                    return signature_fields_item_type_1

                signature_fields_item = _parse_signature_fields_item(signature_fields_item_data)

                signature_fields.append(signature_fields_item)


        webhook_endpoint = d.pop("webhook_endpoint", UNSET)

        _metadata = d.pop("metadata", UNSET)
        metadata: Metadata | Unset
        if isinstance(_metadata,  Unset):
            metadata = UNSET
        else:
            metadata = Metadata.from_dict(_metadata)




        quote_create = cls(
            file=file,
            page_count=page_count,
            signer=signer,
            delivery=delivery,
            branding=branding,
            attestation=attestation,
            original=original,
            expires_in_days=expires_in_days,
            scan_retention_days=scan_retention_days,
            keep_envelope_image=keep_envelope_image,
            signature_fields=signature_fields,
            webhook_endpoint=webhook_endpoint,
            metadata=metadata,
        )


        quote_create.additional_properties = d
        return quote_create

    @property
    def additional_keys(self) -> list[str]:
        return list(self.additional_properties.keys())

    def __getitem__(self, key: str) -> Any:
        return self.additional_properties[key]

    def __setitem__(self, key: str, value: Any) -> None:
        self.additional_properties[key] = value

    def __delitem__(self, key: str) -> None:
        del self.additional_properties[key]

    def __contains__(self, key: str) -> bool:
        return key in self.additional_properties
